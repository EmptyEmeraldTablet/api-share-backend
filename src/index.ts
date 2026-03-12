export interface Env {
	DB: D1Database;
	CORS_ORIGIN?: string;
}

type RawApiKeyRow = {
	id: number;
	provider: string | null;
	base_url: string;
	api_key: string;
	model: string | null;
	endpoint_suffix: string | null;
	validation_prompt: string | null;
	available_models: string | null;
	description: string | null;
	success_count: number;
	fail_count: number;
	created_at: string;
	last_checked: string;
};

type ApiKeyRow = Omit<RawApiKeyRow, 'available_models'> & {
	available_models: string[] | null;
};

type ApiListResponse = {
	success: true;
	data: ApiKeyRow[];
	pagination: {
		total: number;
		limit: number;
		offset: number;
	};
};

class HttpError extends Error {
	status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const API_KEY_MAX_LENGTH = 256;
const DESCRIPTION_MAX_LENGTH = 500;
const PROVIDER_MAX_LENGTH = 40;
const MODEL_MAX_LENGTH = 128;
const ENDPOINT_MAX_LENGTH = 128;
const PROMPT_MAX_LENGTH = 500;
const AVAILABLE_MODELS_MAX_COUNT = 200;

function toInt(value: string | null, fallback: number): number {
	if (!value) return fallback;
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

function getClientIp(request: Request): string | null {
	const direct = request.headers.get('CF-Connecting-IP');
	if (direct && direct.trim().length > 0) return direct.trim();

	const forwarded = request.headers.get('X-Forwarded-For');
	if (!forwarded) return null;

	const [first] = forwarded.split(',');
	return first?.trim() || null;
}

function buildCorsHeaders(request: Request, env: Env): HeadersInit {
	const configured = env.CORS_ORIGIN?.trim();
	const origin = request.headers.get('Origin') || '';
	const allowOrigin = configured && configured.length > 0 ? configured : '*';

	const headers: HeadersInit = {
		'Access-Control-Allow-Origin': allowOrigin === '*' ? '*' : allowOrigin,
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Allow-Headers': 'Content-Type',
		'Access-Control-Max-Age': '86400',
	};

	if (allowOrigin !== '*' && origin) {
		headers['Vary'] = 'Origin';
	}

	return headers;
}

function jsonResponse(request: Request, env: Env, body: unknown, init?: ResponseInit): Response {
	const headers = new Headers(init?.headers);
	const cors = buildCorsHeaders(request, env);
	for (const [key, value] of Object.entries(cors)) {
		headers.set(key, String(value));
	}
	if (!headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json; charset=utf-8');
	}

	return new Response(JSON.stringify(body), {
		...init,
		headers,
	});
}

function errorResponse(request: Request, env: Env, status: number, message: string): Response {
	return jsonResponse(
		request,
		env,
		{
			success: false,
			error: message,
		},
		{ status },
	);
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
	try {
		return (await request.json()) as Record<string, unknown>;
	} catch (error) {
		throw new HttpError(400, 'Invalid JSON body');
	}
}

function validateBaseUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim();
	if (!trimmed) throw new HttpError(400, 'base_url is required');

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch (error) {
		throw new HttpError(400, 'base_url must be a valid URL');
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new HttpError(400, 'base_url must start with http or https');
	}

	return trimmed;
}

function validateApiKey(apiKey: string): string {
	const trimmed = apiKey.trim();
	if (!trimmed) throw new HttpError(400, 'api_key is required');
	if (trimmed.length > API_KEY_MAX_LENGTH) {
		throw new HttpError(400, `api_key must be <= ${API_KEY_MAX_LENGTH} characters`);
	}
	return trimmed;
}

function validateProvider(value: unknown): string {
	const trimmed = String(value ?? '').trim();
	if (!trimmed) throw new HttpError(400, 'provider is required');
	if (trimmed.length > PROVIDER_MAX_LENGTH) {
		throw new HttpError(400, `provider must be <= ${PROVIDER_MAX_LENGTH} characters`);
	}
	return trimmed;
}

function validateModel(value: unknown): string {
	const trimmed = String(value ?? '').trim();
	if (!trimmed) throw new HttpError(400, 'model is required');
	if (trimmed.length > MODEL_MAX_LENGTH) {
		throw new HttpError(400, `model must be <= ${MODEL_MAX_LENGTH} characters`);
	}
	return trimmed;
}

function normalizeEndpointSuffix(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
	if (normalized.length > ENDPOINT_MAX_LENGTH) {
		throw new HttpError(400, `endpoint_suffix must be <= ${ENDPOINT_MAX_LENGTH} characters`);
	}
	return normalized;
}

function validatePrompt(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	if (trimmed.length > PROMPT_MAX_LENGTH) {
		throw new HttpError(400, `validation_prompt must be <= ${PROMPT_MAX_LENGTH} characters`);
	}
	return trimmed;
}

function dedupeStrings(values: string[]): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const value of values) {
		if (!value || seen.has(value)) continue;
		seen.add(value);
		out.push(value);
	}
	return out;
}

function normalizeAvailableModels(value: unknown): string | null {
	if (value === null || value === undefined) return null;

	let list: string[];
	if (Array.isArray(value)) {
		list = value.map((item) => String(item).trim()).filter(Boolean);
	} else if (typeof value === 'string') {
		const trimmed = value.trim();
		if (!trimmed) return null;
		list = trimmed
			.split(/[\s,;]+/)
			.map((item) => item.trim())
			.filter(Boolean);
	} else {
		throw new HttpError(400, 'available_models must be an array or string');
	}

	const normalized = dedupeStrings(list);
	if (normalized.length === 0) return null;
	if (normalized.length > AVAILABLE_MODELS_MAX_COUNT) {
		throw new HttpError(400, `available_models must be <= ${AVAILABLE_MODELS_MAX_COUNT} items`);
	}
	const tooLong = normalized.find((item) => item.length > MODEL_MAX_LENGTH);
	if (tooLong) {
		throw new HttpError(400, `available_models entries must be <= ${MODEL_MAX_LENGTH} characters`);
	}

	return JSON.stringify(normalized);
}

function validateDescription(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	if (trimmed.length > DESCRIPTION_MAX_LENGTH) {
		throw new HttpError(400, `description must be <= ${DESCRIPTION_MAX_LENGTH} characters`);
	}
	return trimmed;
}

function parseJsonArray(value: string | null): string[] | null {
	if (!value) return null;
	try {
		const parsed = JSON.parse(value);
		if (!Array.isArray(parsed)) return null;
		const list = parsed.map((item) => String(item).trim()).filter(Boolean);
		return list.length > 0 ? list : null;
	} catch {
		return null;
	}
}

async function handleOptions(request: Request, env: Env): Promise<Response> {
	const headers = new Headers(buildCorsHeaders(request, env));
	return new Response(null, { status: 204, headers });
}

async function handleGetKeys(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const limit = clamp(toInt(url.searchParams.get('limit'), DEFAULT_LIMIT), 1, MAX_LIMIT);
	const offset = Math.max(0, toInt(url.searchParams.get('offset'), 0));

	const listQuery = env.DB.prepare(
		`SELECT id, provider, base_url, api_key, model, endpoint_suffix, validation_prompt, available_models, description,
		        success_count, fail_count, created_at, last_checked
		 FROM api_keys
		 WHERE hidden = 0
		 ORDER BY id DESC
		 LIMIT ? OFFSET ?;`,
	).bind(limit, offset);

	const countQuery = env.DB.prepare(
		`SELECT COUNT(*) AS total
		 FROM api_keys
		 WHERE hidden = 0;`,
	);

	const [listResult, countResult] = await Promise.all([
		listQuery.all<RawApiKeyRow>(),
		countQuery.first<{ total: number }>(),
	]);

	const total = countResult?.total ?? 0;
	const rows: ApiKeyRow[] = (listResult.results ?? []).map((row) => ({
		...row,
		available_models: parseJsonArray(row.available_models),
	}));

	const response: ApiListResponse = {
		success: true,
		data: rows,
		pagination: {
			total,
			limit,
			offset,
		},
	};

	return jsonResponse(request, env, response);
}

async function handlePostKey(request: Request, env: Env): Promise<Response> {
	const payload = await readJson(request);

	const provider = validateProvider(payload.provider);
	const baseUrl = validateBaseUrl(String(payload.base_url ?? ''));
	const apiKey = validateApiKey(String(payload.api_key ?? ''));
	const model = validateModel(payload.model);
	const endpointSuffix = normalizeEndpointSuffix(payload.endpoint_suffix);
	const validationPrompt = validatePrompt(payload.validation_prompt);
	const availableModels = normalizeAvailableModels(payload.available_models);
	const description = validateDescription(payload.description);
	const submitterIp = getClientIp(request);

	const result = await env.DB.prepare(
		`INSERT INTO api_keys (provider, base_url, api_key, model, endpoint_suffix, validation_prompt, available_models, description, submitter_ip)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
	).bind(provider, baseUrl, apiKey, model, endpointSuffix, validationPrompt, availableModels, description, submitterIp).run();

	const id = result.meta?.last_row_id ?? null;

	return jsonResponse(
		request,
		env,
		{
			success: true,
			id,
		},
		{ status: 201 },
	);
}

async function handlePostFeedback(request: Request, env: Env): Promise<Response> {
	const payload = await readJson(request);
	const apiId = Number(payload.api_id);

	if (!Number.isInteger(apiId) || apiId <= 0) {
		throw new HttpError(400, 'api_id must be a positive integer');
	}
	if (typeof payload.success !== 'boolean') {
		throw new HttpError(400, 'success must be boolean');
	}

	const successDelta = payload.success ? 1 : 0;
	const failDelta = payload.success ? 0 : 1;

	const result = await env.DB.prepare(
		`UPDATE api_keys
		 SET success_count = success_count + ?,
		     fail_count = fail_count + ?,
		     last_checked = CURRENT_TIMESTAMP
		 WHERE id = ? AND hidden = 0;`,
	).bind(successDelta, failDelta, apiId).run();

	const changes = result.meta?.changes ?? 0;
	if (changes === 0) {
		throw new HttpError(404, 'API ID not found');
	}

	return jsonResponse(request, env, { success: true });
}

async function cleanupHiddenApis(db: D1Database): Promise<void> {
	await db.prepare(
		`UPDATE api_keys
		 SET hidden = 1
		 WHERE hidden = 0
		   AND (
			 ((success_count + fail_count) >= 10 AND fail_count * 1.0 / (success_count + fail_count) > 0.7)
			 OR (last_checked < datetime('now', '-30 days'))
		   );`,
	).run();
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		if (request.method === 'OPTIONS') {
			return handleOptions(request, env);
		}

		try {
			const url = new URL(request.url);
			if (request.method === 'GET' && url.pathname === '/api/keys') {
				return await handleGetKeys(request, env);
			}
			if (request.method === 'POST' && url.pathname === '/api/keys') {
				return await handlePostKey(request, env);
			}
			if (request.method === 'POST' && url.pathname === '/api/feedback') {
				return await handlePostFeedback(request, env);
			}

			return errorResponse(request, env, 404, 'Not Found');
		} catch (error) {
			if (error instanceof HttpError) {
				return errorResponse(request, env, error.status, error.message);
			}

			console.error(error);
			return errorResponse(request, env, 500, 'Internal Server Error');
		}
	},

	async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
		ctx.waitUntil(cleanupHiddenApis(env.DB));
	},
} satisfies ExportedHandler<Env>;
