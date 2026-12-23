import { TestBed } from '@angular/core/testing';

import { AuthService } from './auth.service';
import { ConfigService } from './config.service';
import { LoggerService } from './logger.service';
import { HttpClient, HttpHandler } from '@angular/common/http';
import { provideToastr } from 'ngx-toastr';
import { Hub } from 'aws-amplify/utils';
import { Amplify } from 'aws-amplify';
import { Router } from '@angular/router';
import { LoadingService } from './loading.service';
import { Constants } from '../constants';
import { FeatureFlagService } from './feature-flag.service';
import { ToastService, ToastTypes } from './toast.service';
import { MIGRATION_CONFIRMED_KEY, MIGRATION_FINALIZING_KEY } from '../migrate/migration.utils';
import { ServerTimeService } from '@digitalspace/reserve-rec-shared/waiting-room';
import { provideDayUseWaitingRoom } from './waiting-room-host';

describe('AuthService', () => {
  let service: AuthService;
  let loggerService: LoggerService;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [HttpClient, HttpHandler, ConfigService, provideToastr(), provideDayUseWaitingRoom()]
    });
    service = TestBed.inject(AuthService);
    loggerService = TestBed.inject(LoggerService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('formats Cognito PreSignUp refusal messages and normalizes trailing periods', () => {
    expect(service.refusalMessage(
      'OAuthSignInException: PreSignUp failed with error Duplicate account...'
    )).toBe('Duplicate account.');
    expect(service.refusalMessage('A different error')).toBe('');
  });

  it('routes migration prompts using navigation state without exposing the ID in the URL or logs', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    const logError = spyOn(loggerService, 'error');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const addToast = spyOn(TestBed.inject(ToastService), 'addMessage');
    spyOn(TestBed.inject(FeatureFlagService), 'isEnabled').and.returnValue(true);

    await (service as any).listenToAuthEvents();
    const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
    await authListener({
      payload: {
        event: 'signInWithRedirect_failure',
        data: {
          error: Object.assign(new Error(`PreSignUp failed with error A BC Parks account with this email address already exists.$${migrateId}.`), {
            name: 'OAuthSignInException'
          })
        }
      }
    });

    expect(navigate).toHaveBeenCalledWith(['/migrate'], { state: { migrateId } });
    expect(addToast).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(jasmine.any(String));
    expect(JSON.stringify(logError.calls.allArgs())).not.toContain(migrateId);
  });

  it('routes the explicit migration refusal code without relying on the human-readable message', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const addToast = spyOn(TestBed.inject(ToastService), 'addMessage');
    spyOn(TestBed.inject(FeatureFlagService), 'isEnabled').and.returnValue(true);

    await (service as any).listenToAuthEvents();
    const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
    await authListener({
      payload: {
        event: 'signInWithRedirect_failure',
        data: {
          error: `PreSignUp failed with error $BCPARKS_MIGRATION_REQUIRED:${migrateId}.`,
        },
      },
    });

    expect(navigate).toHaveBeenCalledWith(['/migrate'], { state: { migrateId } });
    expect(addToast).not.toHaveBeenCalled();
  });

  it('shows a warning toast for a duplicate account without a migration ID', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    const addToast = spyOn(TestBed.inject(ToastService), 'addMessage');
    spyOn(TestBed.inject(FeatureFlagService), 'isEnabled').and.returnValue(true);

    await (service as any).listenToAuthEvents();
    await authListener({
      payload: {
        event: 'signInWithRedirect_failure',
        data: {
          error: Object.assign(new Error(
            'PreSignUp failed with error A BC Parks account with this email address already exists.'
          ), { name: 'OAuthSignInException' }),
        },
      },
    });

    expect(addToast).toHaveBeenCalledWith(
      'A BC Parks account with this email address already exists.',
      'Login failed',
      ToastTypes.WARNING,
    );
  });

  it('shows an error toast when the migration fails after signup', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const addToast = spyOn(TestBed.inject(ToastService), 'addMessage');
    spyOn(TestBed.inject(FeatureFlagService), 'isEnabled').and.returnValue(true);

    await (service as any).listenToAuthEvents();
    await authListener({
      payload: {
        event: 'signInWithRedirect_failure',
        data: { error: 'OAuthSignInException: PostConfirmation failed with error migration failed' },
      },
    });

    expect(addToast).toHaveBeenCalledWith(
      'We could not complete your account migration. Please try signing in again.',
      'Login failed',
      ToastTypes.ERROR,
    );
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  it('forgets the migration finalize mark when the BCSC sign-in fails', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    spyOn(TestBed.inject(ToastService), 'addMessage');
    spyOn(TestBed.inject(FeatureFlagService), 'isEnabled').and.returnValue(true);
    sessionStorage.setItem(MIGRATION_FINALIZING_KEY, 'true');

    await (service as any).listenToAuthEvents();
    await authListener({
      payload: {
        event: 'signInWithRedirect_failure',
        data: { error: 'OAuthSignInException: PostConfirmation failed with error migration failed' },
      },
    });

    expect(sessionStorage.getItem(MIGRATION_FINALIZING_KEY)).toBeNull();
  });

  describe('navigateAfterSignIn', () => {
    const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
    let router: Router;
    beforeEach(() => {
      router = TestBed.inject(Router);
      spyOn(router, 'navigate').and.resolveTo(true);
      spyOn(router, 'navigateByUrl').and.resolveTo(true);
      sessionStorage.removeItem('returnUrl');
      sessionStorage.removeItem(MIGRATION_CONFIRMED_KEY);
    });
    afterEach(() => {
      sessionStorage.removeItem('returnUrl');
      sessionStorage.removeItem(MIGRATION_CONFIRMED_KEY);
    });

    it('sends a BC Parks user with a confirmed transfer to Step 4 instead of the saved page', async () => {
      sessionStorage.setItem('returnUrl', '/checkout');

      await service.navigateAfterSignIn({ 'custom:migrationPending': 'confirmed', 'custom:migrationId': migrateId });

      expect(router.navigate).toHaveBeenCalledWith(['/migration-confirm']);
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(MIGRATION_CONFIRMED_KEY)).toBe(migrateId);
      expect(sessionStorage.getItem('returnUrl')).toBeNull();
    });

    it('sends a user with a migration still waiting for its email to the saved page', async () => {
      sessionStorage.setItem('returnUrl', '/checkout');

      await service.navigateAfterSignIn({ 'custom:migrationPending': 'true', 'custom:migrationId': migrateId });

      expect(router.navigateByUrl).toHaveBeenCalledWith('/checkout');
      expect(sessionStorage.getItem(MIGRATION_CONFIRMED_KEY)).toBeNull();
    });

    it('sends a user with nothing saved home', async () => {
      await service.navigateAfterSignIn({ 'custom:migrationPending': 'false', 'custom:migrationId': 'none' });

      expect(router.navigateByUrl).toHaveBeenCalledWith('/');
      expect(sessionStorage.getItem('returnUrl')).toBeNull();
    });

    it('sends a user home when the saved page is on another site', async () => {
      sessionStorage.setItem('returnUrl', 'https://example.com/checkout');

      await service.navigateAfterSignIn({ 'custom:migrationPending': 'false', 'custom:migrationId': 'none' });

      expect(router.navigateByUrl).toHaveBeenCalledWith('/');
      expect(sessionStorage.getItem('returnUrl')).toBeNull();
    });
  });

  // Without this the login page sat empty with no way forward (#989).
  it('should log out, explain, and drop the overlay when finishing sign-in fails', async () => {
    let authListener: (capsule: any) => Promise<void>;
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      authListener = listener;
      return () => undefined;
    }) as any);
    const addMessage = spyOn(TestBed.inject(ToastService), 'addMessage');
    const logError = spyOn(loggerService, 'error');
    const logout = spyOn(service, 'logout').and.resolveTo();
    const loading = TestBed.inject(LoadingService);

    await (service as any).listenToAuthEvents();
    // Amplify isn't configured in tests, so fetchUserAttributes rejects.
    await authListener({ payload: { event: 'signedIn' } });

    expect(logError).toHaveBeenCalled();
    expect(addMessage).toHaveBeenCalledWith(Constants.loginIncompleteMessage, 'Login failed', ToastTypes.ERROR);
    expect(logout).toHaveBeenCalled();
    expect(loading.isLoading()).toBeFalse();
  });

  it('should finish init when a redirect sign-in fails while the first sign-in check hangs', async () => {
    const listeners: ((capsule: any) => void)[] = [];
    spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
      listeners.push(listener);
      return () => undefined;
    }) as any);
    spyOn(Amplify, 'configure');
    const check = spyOn(service, 'checkIfSignedIn').and.returnValues(new Promise<void>(() => undefined), Promise.resolve());

    const init = service.init();
    listeners.forEach((listener) => listener({ payload: { event: 'signInWithRedirect_failure', data: {} } }));
    await init;

    expect(check).toHaveBeenCalledTimes(2);
  });

  it('drops the waiting room admission on sign-out so the next account queues for its own', async () => {
    sessionStorage.setItem('wr_admission', JSON.stringify({ facilityKey: 'MODE2#global#1', dateKey: '', tokenExpiry: 9999999999 }));
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    // Amplify isn't configured in tests, so signOut itself may reject.
    await service.logout().catch(() => undefined);

    expect(sessionStorage.getItem('wr_admission')).toBeNull();
  });

  it('should log out when the session has no tokens left', async () => {
    const logout = spyOn(service, 'logout').and.resolveTo();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    await service.setRefresh(true);

    expect(logout).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  describe('token expiry on a device with a wrong clock', () => {
    const MIN = 60_000;
    const deviceNow = Date.UTC(2026, 11, 18, 18, 0, 0);
    const sessionExpiringAt = (expMs: number) => ({
      tokens: { accessToken: { payload: { exp: expMs / 1000 }, toString: () => 'access' } }
    });

    beforeEach(() => {
      jasmine.clock().install();
      jasmine.clock().mockDate(new Date(deviceNow));
    });
    afterEach(() => {
      jasmine.clock().uninstall();
      Amplify.configure({}, {});
    });

    async function scheduledRefreshAfter(tokenLifeMs: number, deviceAheadMs: number): Promise<number> {
      if (deviceAheadMs) {
        TestBed.inject(ServerTimeService).record({ serverTime: deviceNow - deviceAheadMs });
      }
      const getTokens = jasmine.createSpy('getTokens')
        .and.resolveTo(sessionExpiringAt(deviceNow - deviceAheadMs + tokenLifeMs).tokens);
      Amplify.configure({}, { Auth: { tokenProvider: { getTokens } } });
      await service.setRefresh();
      expect(getTokens).toHaveBeenCalledOnceWith({ forceRefresh: false });
      const next = spyOn(service, 'setRefresh').and.resolveTo();
      let elapsed = 0;
      while (!next.calls.count() && elapsed < 2 * tokenLifeMs) {
        jasmine.clock().tick(MIN);
        elapsed += MIN;
      }
      return elapsed;
    }

    it('schedules the refresh at half the token life by server time when the device runs 10 minutes fast', async () => {
      expect(await scheduledRefreshAfter(30 * MIN, 10 * MIN)).toBe(15 * MIN);
    });

    it('schedules the refresh at half the token life with no server offset', async () => {
      expect(await scheduledRefreshAfter(30 * MIN, 0)).toBe(15 * MIN);
    });

    it('does not refresh a token the device clock thinks has expired', async () => {
      TestBed.inject(ServerTimeService).record({ serverTime: deviceNow - 10 * MIN });
      service.jwtToken = 'current';
      service.session.set(sessionExpiringAt(deviceNow - 10 * MIN + 5 * MIN) as any);
      const refresh = spyOn(service, 'setRefresh').and.resolveTo();

      expect(await service.getFreshToken()).toBe('current');
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  // The page that reacts to the user calls the API at once (account migration's Step 2 sends the
  // confirmation email), so the user must not be set before the API token is ready.
  describe('finishing a password sign-in', () => {
    const accessToken = { payload: { exp: Date.now() / 1000 + 3600, sub: 'sub-1' }, toString: () => 'access-token' };
    let authListener: (capsule: any) => Promise<void>;
    let router: Router;

    beforeEach(async () => {
      spyOn(Hub, 'listen').and.callFake(((_channel: string, listener: any) => {
        authListener = listener;
        return () => undefined;
      }) as any);
      // Simulated Cognito: Amplify gets its tokens here and its GetUser call from fetch.
      Amplify.configure(
        { Auth: { Cognito: { userPoolId: 'ca-central-1_test', userPoolClientId: 'client' } } },
        { Auth: { tokenProvider: { getTokens: async () => ({ accessToken }) } as any } }
      );
      spyOn(window, 'fetch').and.callFake(async () => new Response(
        JSON.stringify({ Username: 'sub-1', UserAttributes: [{ Name: 'sub', Value: 'sub-1' }] }),
        { status: 200, headers: { 'content-type': 'application/x-amz-json-1.1' } }
      ));
      router = TestBed.inject(Router);
      spyOn(router, 'navigate').and.resolveTo(true);
      spyOn(router, 'navigateByUrl').and.resolveTo(true);
      sessionStorage.setItem('returnUrl', '/migrate');
      await (service as any).listenToAuthEvents();
    });
    afterEach(() => {
      sessionStorage.removeItem('returnUrl');
      Amplify.configure({}, {});
    });

    it('sets the user only once an API request would carry the token', async () => {
      const tokensWhenUserSet: Promise<string | null>[] = [];
      spyOn(service, 'updateUser').and.callFake((user: any) => {
        tokensWhenUserSet.push(service.getFreshToken());
        service.user.set(user);
      });

      await authListener({ payload: { event: 'signedIn' } });

      expect(service.user()).toEqual(jasmine.objectContaining({ sub: 'sub-1' }));
      expect(await Promise.all(tokensWhenUserSet)).toEqual(['access-token']);
      expect(router.navigateByUrl).toHaveBeenCalledWith('/migrate');
    });

    it('neither sets the user nor navigates again when the session setup signed the user out', async () => {
      spyOn(service, 'setRefresh').and.resolveTo(false);
      const updateUser = spyOn(service, 'updateUser');

      await authListener({ payload: { event: 'signedIn' } });

      expect(updateUser).not.toHaveBeenCalled();
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(TestBed.inject(LoadingService).isLoading()).toBeFalse();
    });
  });

  describe('getFreshToken', () => {
    const sessionWithExp = (secondsLeft: number) => ({
      tokens: { accessToken: { payload: { exp: Date.now() / 1000 + secondsLeft } } }
    });

    it('should return null without refreshing when signed out', async () => {
      const refresh = spyOn(service, 'setRefresh').and.resolveTo();

      expect(await service.getFreshToken()).toBeNull();
      expect(refresh).not.toHaveBeenCalled();
    });

    it('should return the stored token when it has plenty of life left', async () => {
      service.jwtToken = 'current';
      service.session.set(sessionWithExp(600) as any);
      const refresh = spyOn(service, 'setRefresh').and.resolveTo();

      expect(await service.getFreshToken()).toBe('current');
      expect(refresh).not.toHaveBeenCalled();
    });

    it('should force a refresh and return the new token when the token is near expiry', async () => {
      service.jwtToken = 'stale';
      service.session.set(sessionWithExp(30) as any);
      const refresh = spyOn(service, 'setRefresh').and.callFake(async () => {
        service.jwtToken = 'renewed';
        return true;
      });

      expect(await service.getFreshToken()).toBe('renewed');
      expect(refresh).toHaveBeenCalledOnceWith(true);
    });

    it('should return null when the refresh logs the user out', async () => {
      service.jwtToken = 'stale';
      service.session.set(sessionWithExp(-5) as any);
      spyOn(service, 'setRefresh').and.callFake(async () => {
        service.jwtToken = null;
        return false;
      });

      expect(await service.getFreshToken()).toBeNull();
    });

    it('should share one refresh between concurrent callers', async () => {
      service.jwtToken = 'stale';
      service.session.set(sessionWithExp(0) as any);
      const refresh = spyOn(service, 'setRefresh').and.callFake(async () => {
        service.jwtToken = 'renewed';
        return true;
      });

      await Promise.all([service.getFreshToken(), service.getFreshToken()]);

      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });
});
