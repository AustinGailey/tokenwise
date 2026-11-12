export interface Env {
  CONFIG_KV: KVNamespace;
  CACHE_KV: KVNamespace;
  INGEST_URL: string;
  INGEST_SECRET: string;
  KEY_ENCRYPTION_SECRET: string;

  /** Optional upstream overrides (local mock upstream, regional gateways). */
  OPENAI_BASE_URL?: string;
  ANTHROPIC_BASE_URL?: string;

  /** Optional OpenTelemetry export (standard OTel env var names). See otel.ts. */
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_HEADERS?: string;
  OTEL_SERVICE_NAME?: string;
}
