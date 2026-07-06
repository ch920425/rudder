export type GatewayTokenConfig = {
  gatewayTokenSecretRef?: string;
};

type CachedToken = {
  cacheKey: string;
  token: string;
};

let cachedToken: CachedToken | null = null;

function tokenCacheKey(config: GatewayTokenConfig): string {
  const secretRef = config.gatewayTokenSecretRef?.trim();
  return secretRef ? `secret:${secretRef}` : "";
}

export function clearGatewayTokenCache(): void {
  cachedToken = null;
}

export async function resolveGatewayToken(
  config: GatewayTokenConfig,
  resolveSecret: (secretRef: string) => Promise<string>,
): Promise<string> {
  const cacheKey = tokenCacheKey(config);
  if (!cacheKey) return "";
  if (cachedToken?.cacheKey === cacheKey) return cachedToken.token;

  const secretRef = config.gatewayTokenSecretRef!.trim();
  const token = await resolveSecret(secretRef);

  if (token) {
    cachedToken = { cacheKey, token };
  }
  return token;
}
