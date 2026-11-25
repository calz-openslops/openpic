import maxmind, { type CityResponse, type Reader } from 'maxmind';
import type { FastifyBaseLogger } from 'fastify';

function validCountry(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(normalized) ? normalized : undefined;
}

/**
 * Country lookup with three sources, in order:
 * 1. Cloudflare's CF-IPCountry header.
 * 2. An optional local GeoLite2 City database.
 * 3. "Unknown".
 *
 * The raw IP is only used for the lookup, never stored.
 */
export class GeoIpService {
  private constructor(private readonly reader: Reader<CityResponse> | null) {}

  static async create(
    databasePath: string | undefined,
    logger?: FastifyBaseLogger,
  ): Promise<GeoIpService> {
    if (!databasePath) return new GeoIpService(null);

    try {
      const reader = await maxmind.open<CityResponse>(databasePath);
      return new GeoIpService(reader);
    } catch (error) {
      logger?.warn({ err: error, path: databasePath }, 'GeoIP database could not be opened');
      return new GeoIpService(null);
    }
  }

  countryFor(ip: string, headers: Record<string, string | string[] | undefined>): string {
    const cloudflare = headers['cf-ipcountry'];
    const headerValue = Array.isArray(cloudflare) ? cloudflare[0] : cloudflare;
    const fromHeader = validCountry(headerValue);
    if (fromHeader) return fromHeader;

    if (!this.reader) return 'Unknown';

    try {
      const result = this.reader.get(ip);
      return (
        validCountry(result?.country?.iso_code) ??
        validCountry(result?.registered_country?.iso_code) ??
        'Unknown'
      );
    } catch {
      return 'Unknown';
    }
  }
}
