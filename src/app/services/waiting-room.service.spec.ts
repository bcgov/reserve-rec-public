import { TestBed } from '@angular/core/testing';

import { WaitingRoomService } from './waiting-room.service';
import { ApiService } from './api.service';
import { ServerTimeService } from './server-time.service';

describe('WaitingRoomService.hasValidAdmission', () => {
  const deviceNow = Date.UTC(2026, 11, 17, 18, 0, 0);
  const FIFTEEN_MIN = 15 * 60 * 1000;
  let service: WaitingRoomService;
  let serverTime: ServerTimeService;

  const storeAdmission = (tokenExpiryMs: number) => sessionStorage.setItem('wr_admission', JSON.stringify({
    facilityKey: 'c1#dayuse#a1', dateKey: '2026-12-17', tokenExpiry: Math.floor(tokenExpiryMs / 1000), admittedAt: 0,
  }));
  const storeClaims = (...agesMs: number[]) =>
    sessionStorage.setItem('wr_claims', JSON.stringify(agesMs.map(age => deviceNow - age)));

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(deviceNow));
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: {} }] });
    service = TestBed.inject(WaitingRoomService);
    serverTime = TestBed.inject(ServerTimeService);
  });

  afterEach(() => {
    jasmine.clock().uninstall();
    sessionStorage.clear();
  });

  it('accepts an admission that is live on server time when the device clock runs 15 minutes fast', () => {
    serverTime.record({ serverTime: deviceNow - FIFTEEN_MIN });
    storeAdmission(deviceNow - FIFTEEN_MIN + 10 * 60 * 1000);

    expect(service.hasValidAdmission('c1#dayuse#a1', '2026-12-17')).toBeTrue();
  });

  it('rejects an expired admission when the device clock is correct', () => {
    serverTime.record({ serverTime: deviceNow });
    storeAdmission(deviceNow - 60 * 1000);

    expect(service.hasValidAdmission('c1#dayuse#a1', '2026-12-17')).toBeFalse();
  });

  it('accepts an expired-looking admission after 3 claims in the last minute', () => {
    storeAdmission(deviceNow - 60 * 1000);
    storeClaims(40 * 1000, 20 * 1000, 0);

    expect(service.hasValidAdmission('c1#dayuse#a1', '2026-12-17')).toBeTrue();
  });

  it('rejects an expired-looking admission after only 2 claims in the last minute', () => {
    storeAdmission(deviceNow - 60 * 1000);
    storeClaims(20 * 1000, 0);

    expect(service.hasValidAdmission('c1#dayuse#a1', '2026-12-17')).toBeFalse();
  });

  it('ignores claims older than a minute', () => {
    storeAdmission(deviceNow - 60 * 1000);
    storeClaims(61 * 1000, 20 * 1000, 0);

    expect(service.hasValidAdmission('c1#dayuse#a1', '2026-12-17')).toBeFalse();
  });

  it('does not let repeated claims admit a different facility', () => {
    storeAdmission(deviceNow - 60 * 1000);
    storeClaims(40 * 1000, 20 * 1000, 0);

    expect(service.hasValidAdmission('c2#dayuse#a1', '2026-12-17')).toBeFalse();
  });
});
