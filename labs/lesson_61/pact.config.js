/**
 * Pact config mẫu (import từ tests nếu cần tách riêng).
 * Consumer/Provider names phải khớp giữa consumer test & provider verify.
 */
export const PACT_CONFIG = {
  consumer: 'web-frontend',
  provider: 'order-api',
  /** Thư mục sinh file contract */
  pactDir: './pacts',
  /** Broker (tuỳ chọn — Lab 2 nâng cao) */
  brokerBaseUrl: process.env.PACT_BROKER_URL ?? 'http://localhost:9292',
  /** publish/verify token nếu Broker yêu cầu auth */
  brokerToken: process.env.PACT_BROKER_TOKEN,
};

export default PACT_CONFIG;
