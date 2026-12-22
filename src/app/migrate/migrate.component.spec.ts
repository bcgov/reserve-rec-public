import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';
import { LoggerService } from '../services/logger.service';
import { MigrateComponent } from './migrate.component';
import { MIGRATION_EMAIL_SENT_KEY } from './migration.utils';

describe('MigrateComponent', () => {
  const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
  const pendingUser = { 'custom:migrationPending': 'true', 'custom:migrationId': migrateId };
  let fixture: ComponentFixture<MigrateComponent>;
  let component: MigrateComponent;
  let router: Router;
  let user: ReturnType<typeof signal<Record<string, unknown> | null>>;
  let authService: jasmine.SpyObj<AuthService>;
  let apiService: jasmine.SpyObj<ApiService>;

  async function create() {
    fixture = TestBed.createComponent(MigrateComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    sessionStorage.clear();
    window.history.replaceState({ migrateId }, '', '/');
    user = signal<Record<string, unknown> | null>(null);
    authService = jasmine.createSpyObj<AuthService>('AuthService', ['signInWithPassword', 'migrateLogout']);
    (authService as unknown as { user: typeof user }).user = user;
    authService.migrateLogout.and.resolveTo();
    apiService = jasmine.createSpyObj<ApiService>('ApiService', ['post']);
    apiService.post.and.returnValue(of({}));

    await TestBed.configureTestingModule({
      imports: [MigrateComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: ApiService, useValue: apiService },
        { provide: LoggerService, useValue: jasmine.createSpyObj('LoggerService', ['error']) },
      ],
    }).compileComponents();
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  it('reads the migration ID from navigation state and starts on the choice', async () => {
    await create();
    expect(component.migrateId).toBe(migrateId);
    expect(component.step()).toBe('choice');
    expect(fixture.nativeElement.querySelector('app-step-indicator')).toBeNull();
  });

  it('rejects an invalid migration ID', async () => {
    window.history.replaceState({ migrateId: 'not-a-uuid' }, '', '/');
    await create();
    expect(component.migrateId).toBeNull();
  });

  it('returns to the login page to keep the Email and password account', async () => {
    await create();
    component.onContinueWithEmail();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  it('shows Step 1 when the user starts the transfer', async () => {
    await create();
    component.onStartTransfer();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#verify-title')).not.toBeNull();
  });

  it('does not sign in with an incomplete form', async () => {
    await create();
    component.onStartTransfer();
    await component.onSignIn();
    expect(authService.signInWithPassword).not.toHaveBeenCalled();
    expect(component.signInError()).toContain('Check your email and password');
  });

  it('signs in and comes back to this page', async () => {
    authService.signInWithPassword.and.resolveTo({ isSignedIn: true } as never);
    await create();
    component.onStartTransfer();
    component.signInForm.setValue({ email: 'parks@example.test', password: 'Secret123!' });
    await component.onSignIn();
    expect(authService.signInWithPassword).toHaveBeenCalledWith('parks@example.test', 'Secret123!');
    expect(sessionStorage.getItem('returnUrl')).toBe('/migrate');
  });

  it('sends the user to the login page when Cognito asks for another step', async () => {
    authService.signInWithPassword.and.resolveTo({ isSignedIn: false } as never);
    await create();
    component.signInForm.setValue({ email: 'parks@example.test', password: 'Secret123!' });
    await component.onSignIn();
    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { reason: 'migration' } });
  });

  it('shows an error when the sign-in fails', async () => {
    authService.signInWithPassword.and.rejectWith(new Error('NotAuthorizedException'));
    await create();
    component.signInForm.setValue({ email: 'parks@example.test', password: 'wrong' });
    await component.onSignIn();
    expect(component.signInError()).toContain('Check your email and password');
    expect(sessionStorage.getItem('returnUrl')).toBeNull();
  });

  it('moves to Step 2 and sends the email once the pending user signs in', async () => {
    await create();
    user.set(pendingUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.step()).toBe('email');
    expect(apiService.post).toHaveBeenCalledOnceWith(`migrate/${migrateId}/email`, {});
    expect(sessionStorage.getItem(MIGRATION_EMAIL_SENT_KEY)).toBe(migrateId);
  });

  it('does not send the email again when a signed-in user comes back', async () => {
    sessionStorage.setItem(MIGRATION_EMAIL_SENT_KEY, migrateId);
    user.set(pendingUser);
    await create();
    expect(component.step()).toBe('email');
    expect(apiService.post).not.toHaveBeenCalled();
  });

  it('resends the email on request and shows an API error', async () => {
    user.set(pendingUser);
    await create();
    apiService.post.calls.reset();
    apiService.post.and.returnValue(throwError(() => ({ error: { msg: 'Email delivery failed.' } })));

    await component.sendEmail();

    expect(apiService.post).toHaveBeenCalledWith(`migrate/${migrateId}/email`, {});
    expect(component.emailError()).toBe('Email delivery failed.');
    expect(component.emailSending()).toBeFalse();
    expect(sessionStorage.getItem(MIGRATION_EMAIL_SENT_KEY)).toBeNull();
  });

  it('signs out a user who signed in to an account without this migration', async () => {
    await create();
    component.onStartTransfer();
    user.set({ 'custom:migrationPending': 'false', 'custom:migrationId': 'none' });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.step()).toBe('verify');
    expect(component.signInError()).toContain('valid migration request');
    expect(authService.migrateLogout).toHaveBeenCalled();
    expect(apiService.post).not.toHaveBeenCalled();
  });

  it('leaves a user with a confirmed transfer to the Step 4 redirect', async () => {
    await create();
    component.onStartTransfer();
    user.set({ 'custom:migrationPending': 'confirmed', 'custom:migrationId': migrateId });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.step()).toBe('verify');
    expect(component.signInError()).toBe('');
    expect(authService.migrateLogout).not.toHaveBeenCalled();
    expect(apiService.post).not.toHaveBeenCalled();
  });

  describe('accessibility', () => {
    async function render() {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('moves focus to Step 1 when the user starts the transfer (WCAG 2.4.3)', async () => {
      await create();
      component.onStartTransfer();
      await render();

      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('#verify-title'));
    });

    it('does not move focus when a signed-in user opens the page on Step 2', async () => {
      user.set(pendingUser);
      await create();
      await render();

      expect(component.step()).toBe('email');
      expect(document.activeElement).not.toBe(fixture.nativeElement.querySelector('#email-title'));
    });

    it('ties the sign-in error to both fields (WCAG 3.3.1)', async () => {
      await create();
      component.onStartTransfer();
      await component.onSignIn();
      await render();

      for (const id of ['#migrate-email', '#migrate-password']) {
        const input: HTMLInputElement = fixture.nativeElement.querySelector(id);
        expect(input.getAttribute('aria-describedby')).toBe('migrate-sign-in-error');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(input.required).toBeTrue();
      }
    });
  });
});
