import { Component, ElementRef, Injector, afterNextRender, effect, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { lastValueFrom } from 'rxjs';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';
import { LoggerService } from '../services/logger.service';
import { StepIndicatorComponent } from '../shared/components/step-indicator/step-indicator.component';
import {
  MIGRATION_EMAIL_SENT_KEY,
  MIGRATION_STEPS,
  confirmedMigrationId,
  isMigrationId,
  pendingMigrationId,
  readApiError,
} from './migration.utils';

// choice: the BCSC sign-in was refused because the email belongs to an Email and password account.
// verify: Step 1, sign in to that account. email: Step 2, confirm by email.
type MigrateStep = 'choice' | 'verify' | 'email';

const SIGN_IN_ERROR = 'We could not sign you in. Check your email and password and try again.';
const NO_MIGRATION_ERROR = 'We could not find a valid migration request. Please try signing in with BCSC again.';
const EMAIL_ERROR = 'We could not send the confirmation email. Please try again.';

@Component({
  selector: 'app-migrate',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, StepIndicatorComponent],
  templateUrl: './migrate.component.html',
  styleUrl: './migrate.component.scss'
})
export class MigrateComponent {
  readonly steps = MIGRATION_STEPS;
  migrateId: string | null;
  step = signal<MigrateStep>('choice');
  signingIn = signal(false);
  signInError = signal('');
  emailSending = signal(false);
  emailError = signal('');
  // Set by a user action. The step change then removes the control that had focus, so focus moves to the
  // new step's heading (WCAG 2.4.3). Not set when a signed-in user opens this page on Step 2.
  private moveFocusOnStepChange = false;

  signInForm = new FormGroup({
    email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  constructor(
    private router: Router,
    private authService: AuthService,
    private apiService: ApiService,
    private loggerService: LoggerService,
    private host: ElementRef<HTMLElement>,
    private injector: Injector,
  ) {
    // The refused BCSC sign-in passes the migration ID in navigation state.
    const state = this.router.currentNavigation()?.extras.state || window.history.state;
    this.migrateId = isMigrationId(state?.['migrateId']) ? state['migrateId'] : null;

    // Step 1 signs in here, but the auth service sets the user later, after its Hub event.
    // A user who signs in on /login (password reset, extra Cognito step) also lands here.
    effect(() => {
      const user = this.authService.user();
      untracked(() => this.onUserChange(user));
    });

    effect(() => {
      this.step();
      if (!this.moveFocusOnStepChange) return;
      afterNextRender(() => {
        this.host.nativeElement.querySelector<HTMLElement>('[data-view-focus]')?.focus();
      }, { injector: this.injector });
    });
  }

  onContinueWithEmail() {
    this.router.navigate(['/login']);
  }

  onStartTransfer() {
    this.moveFocusOnStepChange = true;
    this.step.set('verify');
  }

  async onSignIn() {
    if (this.signingIn()) return;
    if (this.signInForm.invalid) {
      this.signInForm.markAllAsTouched();
      this.signInError.set(SIGN_IN_ERROR);
      return;
    }

    this.moveFocusOnStepChange = true;
    this.signingIn.set(true);
    this.signInError.set('');
    // After sign-in the auth service goes to returnUrl, or home without one.
    sessionStorage.setItem('returnUrl', '/migrate');
    try {
      const { email, password } = this.signInForm.getRawValue();
      const { isSignedIn } = await this.authService.signInWithPassword(email, password);
      if (!isSignedIn) {
        // Cognito wants another step, such as confirming the account. The login page handles those.
        await this.router.navigate(['/login'], { queryParams: { reason: 'migration' } });
      }
    } catch (error) {
      sessionStorage.removeItem('returnUrl');
      this.loggerService.error(error);
      this.signInError.set(SIGN_IN_ERROR);
    } finally {
      this.signingIn.set(false);
    }
  }

  async sendEmail(firstSend = false) {
    const migrateId = this.migrateId;
    if (!migrateId || this.emailSending()) return;
    if (firstSend && sessionStorage.getItem(MIGRATION_EMAIL_SENT_KEY) === migrateId) return;

    // Mark it sent before the request, so a second navigation here cannot send it twice
    sessionStorage.setItem(MIGRATION_EMAIL_SENT_KEY, migrateId);
    this.emailSending.set(true);
    this.emailError.set('');
    try {
      await lastValueFrom(this.apiService.post(`migrate/${migrateId}/email`, {}));
    } catch (error) {
      sessionStorage.removeItem(MIGRATION_EMAIL_SENT_KEY);
      this.loggerService.error(error);
      this.emailError.set(readApiError(error, EMAIL_ERROR));
    } finally {
      this.emailSending.set(false);
    }
  }

  private onUserChange(user: Record<string, unknown> | null) {
    // A confirmed transfer is finished on /migration-confirm; the auth service sends the user there
    if (!user || confirmedMigrationId(user)) return;
    const migrateId = pendingMigrationId(user);
    if (migrateId) {
      this.migrateId = migrateId;
      this.step.set('email');
      void this.sendEmail(true);
    } else if (this.step() === 'verify') {
      // Signed in to an account that does not own this migration
      this.signInError.set(NO_MIGRATION_ERROR);
      void this.authService.migrateLogout();
    }
  }
}
