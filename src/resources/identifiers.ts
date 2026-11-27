import { ValidationError } from '../errors.js';
import type { IdentifierCheckResult } from '../types.js';
import { Resource } from './base.js';

export class IdentifiersResource extends Resource {
  async check(identifier: string): Promise<IdentifierCheckResult> {
    try {
      const res = await this.http.request({ method: 'POST', path: '/identifier/check', body: { identifier } });
      return res.json as IdentifierCheckResult;
    } catch (error) {
      if (error instanceof ValidationError && isInvalidIdentifierBody(error.body)) {
        return error.body;
      }
      throw error;
    }
  }
}

function isInvalidIdentifierBody(body: unknown): body is Extract<IdentifierCheckResult, { valid: false }> {
  return typeof body === 'object' && body !== null && (body as { valid?: unknown }).valid === false;
}
