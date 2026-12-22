import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  Navigation,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { AuthService } from '../services/auth.service';
import { migrateGuard } from './migrate.guard';

describe('migrateGuard', () => {
  const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
  let router: jasmine.SpyObj<Router>;
  let user: ReturnType<typeof signal<Record<string, unknown> | null>>;
  let authService: jasmine.SpyObj<AuthService>;

  const runGuard = () => TestBed.runInInjectionContext(() => migrateGuard(
    {} as ActivatedRouteSnapshot,
    {} as RouterStateSnapshot,
  ));

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    router = jasmine.createSpyObj<Router>('Router', ['currentNavigation', 'createUrlTree']);
    router.currentNavigation.and.returnValue(null);
    router.createUrlTree.and.returnValue({} as UrlTree);
    user = signal<Record<string, unknown> | null>(null);
    authService = jasmine.createSpyObj<AuthService>('AuthService', ['checkIfSignedIn', 'setRefresh']);
    (authService as unknown as { user: typeof user }).user = user;
    authService.checkIfSignedIn.and.resolveTo();
    authService.setRefresh.and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: authService },
      ],
    });
  });

  it('allows a valid migration ID from navigation state', async () => {
    const urlTree = {} as UrlTree;
    router.currentNavigation.and.returnValue({
      id: 1,
      initialUrl: urlTree,
      extractedUrl: urlTree,
      trigger: 'imperative',
      extras: { state: { migrateId } },
      previousNavigation: null,
      abort: () => undefined,
    } satisfies Navigation);

    expect(await runGuard()).toBe(true);
    expect(router.createUrlTree).not.toHaveBeenCalled();
  });

  it('allows a valid migration ID from browser history state', async () => {
    window.history.replaceState({ migrateId }, '', '/');
    expect(await runGuard()).toBe(true);
  });

  it('allows a signed-in user with a pending migration', async () => {
    user.set({ 'custom:migrationPending': 'true', 'custom:migrationId': migrateId });
    expect(await runGuard()).toBe(true);
    expect(authService.checkIfSignedIn).not.toHaveBeenCalled();
  });

  it('checks for a session started in another tab', async () => {
    authService.checkIfSignedIn.and.callFake(async () => {
      user.set({ 'custom:migrationPending': 'true', 'custom:migrationId': migrateId });
    });
    expect(await runGuard()).toBe(true);
    expect(authService.setRefresh).toHaveBeenCalled();
  });

  it('redirects a signed-in user without a pending migration', async () => {
    user.set({ 'custom:migrationPending': 'false', 'custom:migrationId': 'none' });
    const redirect = {} as UrlTree;
    router.createUrlTree.and.returnValue(redirect);
    expect(await runGuard()).toBe(redirect);
  });

  it('redirects when the migration ID is missing or malformed', async () => {
    window.history.replaceState({ migrateId: 'not-a-uuid' }, '', '/');
    const redirect = {} as UrlTree;
    router.createUrlTree.and.returnValue(redirect);

    expect(await runGuard()).toBe(redirect);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/']);
  });
});
