/** The server decides Premium: its 402/429 answers are what open the paywall or the monthly-limit sheet. */
import { ApiError, toApiError } from '@/api/client';
import { planBlockOf } from '@/lib/premium';

describe('planBlockOf', () => {
  it('maps 402 premium_required to the locked feature', () => {
    const err = toApiError(402, { error: { code: 'premium_required', message: 'El probador virtual es parte de DressIt Premium.', details: { feature: 'tryOn' } } });
    expect(planBlockOf(err)).toEqual({ kind: 'premium', feature: 'tryOn', message: 'El probador virtual es parte de DressIt Premium.' });
  });

  it('maps 429 quota_exceeded to the spent allowance', () => {
    const err = toApiError(429, { error: { code: 'quota_exceeded', message: 'Has usado las 10 fotos de estudio de este mes.', details: { feature: 'studioPhoto', limit: 10 } } });
    expect(planBlockOf(err)).toEqual({ kind: 'quota', feature: 'studioPhoto', limit: 10, message: 'Has usado las 10 fotos de estudio de este mes.' });
  });

  it('leaves the plain rate limit and every other error alone', () => {
    expect(planBlockOf(toApiError(429, { error: { code: 'rate_limited', message: 'Demasiadas peticiones.' } }))).toBeNull();
    expect(planBlockOf(toApiError(402, '<html>'))).toBeNull();
    expect(planBlockOf(new ApiError(0, 'network_error', 'Sin conexión'))).toBeNull();
    expect(planBlockOf(new Error('boom'))).toBeNull();
    expect(planBlockOf(undefined)).toBeNull();
  });

  it('opens the paywall even for a feature this version does not know yet', () => {
    const err = toApiError(402, { error: { code: 'premium_required', message: 'Es parte de Premium.', details: { feature: 'somethingNew' } } });
    expect(planBlockOf(err)).toMatchObject({ kind: 'premium', feature: 'somethingNew' });
  });
});
