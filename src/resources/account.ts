import type { Account } from '../types.js';
import { unwrapData } from '../normalize.js';
import { Resource } from './base.js';

export class AccountResource extends Resource {
  async get(): Promise<Account> {
    const res = await this.http.request({ method: 'GET', path: '/account' });
    return unwrapData<Account>(res.json);
  }
}
