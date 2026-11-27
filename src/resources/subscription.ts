import type { SubscriptionStatus } from '../types.js';
import { unwrapData } from '../normalize.js';
import { Resource } from './base.js';

export class SubscriptionResource extends Resource {
  async get(): Promise<SubscriptionStatus> {
    const res = await this.http.request({ method: 'GET', path: '/subscription' });
    return unwrapData<SubscriptionStatus>(res.json);
  }
}
