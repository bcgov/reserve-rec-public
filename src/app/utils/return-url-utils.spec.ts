import { toRoutePath } from './return-url-utils';

const BASE = 'https://test-reserve.bcparks.ca/dayuse/';

describe('toRoutePath', () => {
  it('keeps a route path as it is', () => {
    expect(toRoutePath('/facility/bcparks_7/structure/1', BASE)).toBe('/facility/bcparks_7/structure/1');
    expect(toRoutePath('/checkout', BASE)).toBe('/checkout');
  });

  it('strips the base href a cached waiting room page leaves on', () => {
    expect(toRoutePath('/dayuse/facility/bcparks_7/structure/1', BASE)).toBe('/facility/bcparks_7/structure/1');
  });

  it('strips the origin and base from a whole URL, keeping the query', () => {
    expect(toRoutePath(`${BASE}facility/bcparks_7/structure/1?activity=4&visitors=2`, BASE))
      .toBe('/facility/bcparks_7/structure/1?activity=4&visitors=2');
  });

  it('refuses another origin', () => {
    expect(toRoutePath('https://example.com/dayuse/facility/1', BASE)).toBeNull();
  });

  it('has nothing to navigate to when nothing was stored', () => {
    expect(toRoutePath(null, BASE)).toBeNull();
    expect(toRoutePath('', BASE)).toBeNull();
  });
});
