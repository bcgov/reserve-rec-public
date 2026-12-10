import { toWorldlineBillingLocation } from './worldline-billing-location';

describe('toWorldlineBillingLocation', () => {
  it('converts the District of Columbia name and ISO code', () => {
    for (const province of ['District of Columbia', 'DC', 'US-DC']) {
      expect(toWorldlineBillingLocation(province, 'US')).toEqual({ country: 'US', province: 'DC' });
    }
  });

  it('strips the country prefix for unmapped Canadian and US codes', () => {
    expect(toWorldlineBillingLocation(' ca-zz ', 'CA')).toEqual({ country: 'CA', province: 'ZZ' });
    expect(toWorldlineBillingLocation(' us-zz ', 'US')).toEqual({ country: 'US', province: 'ZZ' });
  });
});
