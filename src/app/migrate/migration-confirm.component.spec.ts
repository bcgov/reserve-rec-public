import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';
import { ToastService, ToastTypes } from '../services/toast.service';
import { MigrationConfirmComponent } from './migration-confirm.component';
import { MIGRATION_CONFIRMED_KEY, MIGRATION_FINALIZING_KEY } from './migration.utils';

describe('MigrationConfirmComponent', () => {
  let fixture: ComponentFixture<MigrationConfirmComponent>;
  let component: MigrationConfirmComponent;
  const apiService = jasmine.createSpyObj<ApiService>('ApiService', ['post']);
  const authService = jasmine.createSpyObj<AuthService>('AuthService', ['migrateLogout', 'loginWithProvider', 'getCurrentUser']);
  const router = jasmine.createSpyObj<Router>('Router', ['navigate']);
  const toastService = jasmine.createSpyObj<ToastService>('ToastService', ['addMessage']);
  const migrateId = '4e707c5a-68f1-4728-b09e-2b5b691b86e6';
  const token = 'a'.repeat(43);
  let fragment: string;
  let statusResponse: any;
  let confirmResponse: any;

  async function create() {
    fixture = TestBed.createComponent(MigrationConfirmComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    sessionStorage.clear();
    fragment = `migrateId=${migrateId}&token=${token}`;
    apiService.post.calls.reset();
    statusResponse = of({ data: { status: 'pending' } });
    confirmResponse = of({ data: { status: 'confirmed' }, msg: 'Migration confirmed.' });
    apiService.post.and.callFake((url: string) => (url === 'migrate/status' ? statusResponse : confirmResponse));
    authService.migrateLogout.calls.reset();
    authService.migrateLogout.and.resolveTo();
    authService.loginWithProvider.calls.reset();
    authService.getCurrentUser.and.returnValue(null);
    router.navigate.calls.reset();
    toastService.addMessage.calls.reset();
    await TestBed.configureTestingModule({
      imports: [MigrationConfirmComponent],
      providers: [
        { provide: ApiService, useValue: apiService },
        { provide: AuthService, useValue: authService },
        { provide: Router, useValue: router },
        { provide: ToastService, useValue: toastService },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { get fragment() { return fragment; } } },
        },
      ],
    }).compileComponents();
  });

  it('waits for the user to start the transfer', async () => {
    await create();
    expect(apiService.post).toHaveBeenCalledOnceWith('migrate/status', { migrateId, token });
    expect(component.view()).toBe('review');
  });

  it('returns home on cancel without confirming', async () => {
    await create();
    component.onCancel();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
    expect(apiService.post).not.toHaveBeenCalledWith('migrate/confirm', jasmine.anything());
  });

  it('confirms the emailed token, signs the user out and offers BCSC sign-in', async () => {
    await create();
    await component.confirmMigration();
    fixture.detectChanges();

    expect(apiService.post).toHaveBeenCalledWith('migrate/confirm', { migrateId, token });
    expect(authService.migrateLogout).toHaveBeenCalled();
    expect(component.view()).toBe('ready');
    expect(fixture.nativeElement.querySelector('.login-choice-button')).not.toBeNull();
  });

  it('marks the BCSC sign-in that finishes the transfer', async () => {
    await create();
    await component.onFinalizeWithBcsc();
    expect(sessionStorage.getItem(MIGRATION_FINALIZING_KEY)).toBe('true');
    expect(authService.loginWithProvider).toHaveBeenCalledWith('bcsc');
  });

  it('does not call the API with an invalid link', async () => {
    fragment = `migrateId=invalid&token=${token}`;
    await create();
    await component.confirmMigration();
    fixture.detectChanges();

    expect(apiService.post).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('incomplete or damaged');
    expect(component.canRetry()).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Try again');
  });

  it('shows an API error without signing the user out', async () => {
    confirmResponse = throwError(() => ({ status: 410, error: { msg: 'This link has expired.' } }));
    await create();
    await component.confirmMigration();

    expect(component.view()).toBe('error');
    expect(component.errorMessage()).toBe('This link has expired.');
    // The API gives the same answer again, so only the BCSC sign-in is offered
    expect(component.canRetry()).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Try again');
    expect(authService.migrateLogout).not.toHaveBeenCalled();
  });

  it('sends the user home if the migration completes before they start the transfer', async () => {
    confirmResponse = of({ data: { status: 'completed' }, msg: 'Migration already ready.' });
    await create();
    await component.confirmMigration();

    expect(router.navigate).toHaveBeenCalledWith(['/']);
    expect(toastService.addMessage).toHaveBeenCalledWith(jasmine.any(String), jasmine.any(String), ToastTypes.INFO);
    expect(authService.migrateLogout).not.toHaveBeenCalled();
  });

  it('sends a completed link home on load without showing the transfer step', async () => {
    statusResponse = of({ data: { status: 'completed' } });
    await create();

    expect(router.navigate).toHaveBeenCalledWith(['/']);
    expect(toastService.addMessage).toHaveBeenCalledWith(jasmine.any(String), jasmine.any(String), ToastTypes.INFO);
    expect(apiService.post).not.toHaveBeenCalledWith('migrate/confirm', jasmine.anything());
    expect(fixture.nativeElement.textContent).not.toContain('Start transfer');
  });

  it('goes straight to BCSC sign-in on load when the link was already confirmed', async () => {
    statusResponse = of({ data: { status: 'confirmed' } });
    await create();

    expect(apiService.post).toHaveBeenCalledWith('migrate/confirm', { migrateId, token });
    expect(authService.migrateLogout).toHaveBeenCalled();
    expect(component.view()).toBe('ready');
    expect(fixture.nativeElement.querySelector('.login-choice-button')).not.toBeNull();
  });

  it('shows the status error on load and retries the status check', async () => {
    statusResponse = throwError(() => ({ status: 503, error: { msg: 'Service unavailable.' } }));
    await create();

    expect(component.view()).toBe('error');
    expect(component.canRetry()).toBeTrue();
    expect(fixture.nativeElement.textContent).not.toContain('Start transfer');

    statusResponse = of({ data: { status: 'pending' } });
    component.retry();
    await fixture.whenStable();

    expect(apiService.post.calls.allArgs().map(([url]) => url)).toEqual(['migrate/status', 'migrate/status']);
    expect(component.view()).toBe('review');
  });

  it('shows a spinner while the status check runs', () => {
    statusResponse = new Subject();
    fixture = TestBed.createComponent(MigrationConfirmComponent);
    fixture.detectChanges();

    expect(fixture.componentInstance.view()).toBe('checking');
    expect(fixture.nativeElement.querySelector('.spinner-grow')).not.toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Start transfer');
  });

  describe('BC Parks sign-in after the transfer was started', () => {
    beforeEach(() => {
      fragment = '';
      sessionStorage.setItem(MIGRATION_CONFIRMED_KEY, migrateId);
    });

    // The value comes from the user's own attributes, so a stale or forged one must not sign them out
    it('shows Step 4 without the emailed link and keeps the user signed in', async () => {
      await create();

      expect(apiService.post).not.toHaveBeenCalled();
      expect(authService.migrateLogout).not.toHaveBeenCalled();
      expect(component.view()).toBe('ready');
      expect(fixture.nativeElement.querySelector('.login-choice-button')).not.toBeNull();
    });

    it('lets the user leave Step 4 still signed in', async () => {
      await create();
      const home = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Back to home');
      home!.click();

      expect(router.navigate).toHaveBeenCalledWith(['/']);
      expect(authService.migrateLogout).not.toHaveBeenCalled();
    });

    it('signs the user out only when they pick the BCSC sign-in', async () => {
      authService.getCurrentUser.and.returnValue({ sub: 'parks-user' });
      await create();
      await component.onFinalizeWithBcsc();

      expect(authService.migrateLogout).toHaveBeenCalled();
      expect(authService.loginWithProvider).toHaveBeenCalledWith('bcsc');
    });

    it('forgets the confirmed transfer when the user goes to BCSC sign-in', async () => {
      await create();
      await component.onFinalizeWithBcsc();

      expect(sessionStorage.getItem(MIGRATION_CONFIRMED_KEY)).toBeNull();
      expect(authService.loginWithProvider).toHaveBeenCalledWith('bcsc');
    });

    it('uses the emailed link when one is present', async () => {
      fragment = `migrateId=${migrateId}&token=${token}`;
      await create();

      expect(apiService.post).toHaveBeenCalledWith('migrate/status', { migrateId, token });
      expect(component.view()).toBe('review');
    });
  });

  it('shows the invalid link error without a link or a confirmed transfer', async () => {
    fragment = '';
    await create();

    expect(component.view()).toBe('error');
    expect(component.canRetry()).toBeFalse();
  });

  it('marks Transfer account as done on Step 4', async () => {
    await create();
    await component.confirmMigration();
    fixture.detectChanges();

    const steps = fixture.nativeElement.querySelectorAll('app-step-indicator li');
    expect(steps[2].classList).toContain('completed');
    expect(steps[3].classList).toContain('active');
  });

  it('signs out an open session before the finalize BCSC sign-in and still marks it', async () => {
    await create();
    authService.migrateLogout.calls.reset();
    authService.getCurrentUser.and.returnValue({ sub: 'parks-user' });
    sessionStorage.setItem(MIGRATION_CONFIRMED_KEY, migrateId);

    await component.onFinalizeWithBcsc();

    expect(authService.migrateLogout).toHaveBeenCalled();
    expect(sessionStorage.getItem(MIGRATION_FINALIZING_KEY)).toBe('true');
    expect(sessionStorage.getItem(MIGRATION_CONFIRMED_KEY)).toBeNull();
    expect(authService.loginWithProvider).toHaveBeenCalledWith('bcsc');
  });

  it('offers a BCSC sign-in after an error without the transfer success mark', async () => {
    statusResponse = throwError(() => ({ status: 410, error: { msg: 'The migration confirmation link has expired.' } }));
    sessionStorage.setItem(MIGRATION_FINALIZING_KEY, 'true');
    await create();

    expect(fixture.nativeElement.querySelector('.login-choice-button')).not.toBeNull();
    await component.onRestartWithBcsc();

    expect(sessionStorage.getItem(MIGRATION_FINALIZING_KEY)).toBeNull();
    expect(authService.loginWithProvider).toHaveBeenCalledWith('bcsc');
  });

  it('offers Back to home on an error screen', async () => {
    statusResponse = throwError(() => ({ status: 404, error: { msg: 'We could not find this migration request.' } }));
    await create();

    const home = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Back to home');
    expect(home).toBeDefined();
    expect(fixture.nativeElement.textContent).not.toContain('Try again');
    home!.click();

    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  describe('focus (WCAG 2.4.3)', () => {
    async function render() {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('does not move focus when the page first loads', async () => {
      await create();
      await render();

      expect(document.activeElement).not.toBe(fixture.nativeElement.querySelector('[data-view-focus]'));
    });

    it('moves focus to the success alert after Start transfer replaces the button', async () => {
      await create();
      await component.confirmMigration(true);
      await render();

      const alert = fixture.nativeElement.querySelector('.alert-success');
      expect(alert.hasAttribute('data-view-focus')).toBeTrue();
      expect(document.activeElement).toBe(alert);
    });

    it('moves focus to the error after a failed Start transfer', async () => {
      confirmResponse = throwError(() => ({ status: 410, error: { msg: 'This link has expired.' } }));
      await create();
      await component.confirmMigration(true);
      await render();

      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('.alert-danger'));
    });
  });
});
