ALTER TABLE api_keys ADD COLUMN provider TEXT;
ALTER TABLE api_keys ADD COLUMN model TEXT;
ALTER TABLE api_keys ADD COLUMN endpoint_suffix TEXT;
ALTER TABLE api_keys ADD COLUMN validation_prompt TEXT;
ALTER TABLE api_keys ADD COLUMN available_models TEXT;
