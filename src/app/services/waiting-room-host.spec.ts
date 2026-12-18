import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WAITING_ROOM_CONFIG, WAITING_ROOM_HOST } from '@digitalspace/reserve-rec-shared/waiting-room';
import { of } from 'rxjs';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { CartService } from './cart.service';
import { ConfigService } from './config.service';
import { LoadingService } from './loading.service';
import { DayUseWaitingRoomHost, provideDayUseWaitingRoom } from './waiting-room-host';

describe('DayUseWaitingRoomHost', () => {
  const heldItem = { collectionId: 'c1', activityType: 'dayuse', activityId: 'a1', startDate: '2026-12-17', waitingRoomActive: true };
  let api: jasmine.SpyObj<ApiService>;
  let user: ReturnType<typeof signal<unknown>>;

  beforeEach(() => {
    api = jasmine.createSpyObj<ApiService>('ApiService', ['get', 'post']);
    user = signal<unknown>(null);
    TestBed.configureTestingModule({
      providers: [
        provideDayUseWaitingRoom(),
        { provide: ApiService, useValue: api },
        { provide: AuthService, useValue: { getCurrentUser: () => user() } },
        { provide: CartService, useValue: { items: () => [{ ...heldItem, waitingRoomActive: false, activityId: 'a0' }, heldItem] } },
        { provide: ConfigService, useValue: { config: { PUBLIC_USER_POOL_CLIENT_ID: 'test-client' } } },
      ],
    });
  });

  it('runs the day use queue with this app as the host', () => {
    expect(TestBed.inject(WAITING_ROOM_CONFIG).offering).toBe('dayuse');
    expect(TestBed.inject(WAITING_ROOM_HOST)).toBeInstanceOf(DayUseWaitingRoomHost);
  });

  it('maps the waiting room calls onto the app services', () => {
    const host = TestBed.inject(WAITING_ROOM_HOST);
    api.get.and.returnValue(of('got'));
    api.post.and.returnValue(of('posted'));

    host.get('waiting-room/mode2/status', { offering: 'dayuse' });
    host.post('waiting-room/heartbeat', {});

    expect(api.get).toHaveBeenCalledWith('waiting-room/mode2/status', { offering: 'dayuse' });
    expect(api.post).toHaveBeenCalledWith('waiting-room/heartbeat', {});
    expect(host.signedIn()).toBeFalse();
    user.set({ sub: 'user-1' });
    expect(host.signedIn()).toBeTrue();
    expect(host.waitingRoomCartItem()).toEqual(jasmine.objectContaining({ activityId: 'a1' }));
    expect(host.cognitoClientId()).toBe('test-client');
  });

  it('shows the loading overlay until the returned undo runs', () => {
    const loading = TestBed.inject(LoadingService);

    const hide = TestBed.inject(WAITING_ROOM_HOST).showRedirectOverlay();
    expect(loading.isLoading()).toBeTrue();

    hide();
    expect(loading.isLoading()).toBeFalse();
  });
});
