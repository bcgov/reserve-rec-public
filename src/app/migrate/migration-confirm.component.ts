import { Component, ElementRef, Injector, OnInit, afterNextRender, effect, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { lastValueFrom } from 'rxjs';
import { ApiService } from '../services/api.service';
import { AuthService } from '../services/auth.service';
import { ToastService, ToastTypes } from '../services/toast.service';
import { StepIndicatorComponent } from '../shared/components/step-indicator/step-indicator.component';
import { MIGRATION_CONFIRMED_KEY, MIGRATION_FINALIZING_KEY, MIGRATION_STEPS, isMigrationId, readApiError } from './migration.utils';

const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;
const INVALID_LINK_ERROR = 'This link is incomplete or damaged. Open the link in your most recent email, or log in with your BC Services Card account to start again.';
const CHECK_ERROR = 'We could not check this migration. Please try again.';
const CONFIRM_ERROR = 'We could not confirm this migration. Please try again.';

// No response, or a server error: the same request can work a moment later
function isTransientError(error: unknown): boolean {
  const status = (error as { status?: unknown })?.status;
  return typeof status !== 'number' || status === 0 || status >= 500;
}

// checking: reading the link's status on load. review: Step 3 before the user starts the transfer.
// transferring: the confirm request is running. ready: confirmed, sign in with BCSC to finish.
type ConfirmView = 'checking' | 'review' | 'transferring' | 'ready' | 'error';

@Component({
  selector: 'app-migration-confirm',
  standalone: true,
  imports: [StepIndicatorComponent],
  styleUrls: ['./migration-confirm.component.scss'],
  templateUrl: './migration-confirm.component.html',
})
export class MigrationConfirmComponent implements OnInit {
  readonly steps = MIGRATION_STEPS;
  view = signal<ConfirmView>('checking');
  errorMessage = signal('');
  // Only a network or server error is worth repeating; the API gives the same answer to a 4xx
  canRetry = signal(false);
  // Try again repeats the status check when that is what failed
  private retryStatus = false;
  // Set once the user acts on this page. A view change then replaces the button that had focus, so focus moves
  // to the new view (WCAG 2.4.3). Not set on first load, so the user starts at the top of the page.
  private moveFocusOnViewChange = false;
  private migrateId = '';
  private token = '';

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private apiService: ApiService,
    private authService: AuthService,
    private toastService: ToastService,
    private host: ElementRef<HTMLElement>,
    private injector: Injector,
  ) {
    effect(() => {
      this.view();
      if (!this.moveFocusOnViewChange) return;
      afterNextRender(() => {
        this.host.nativeElement.querySelector<HTMLElement>('[data-view-focus]')?.focus();
      }, { injector: this.injector });
    });
  }

  ngOnInit() {
    // The emailed link carries the ID and token in the fragment, so they never reach server logs.
    const fragment = new URLSearchParams(this.route.snapshot.fragment || '');
    this.migrateId = fragment.get('migrateId') || '';
    this.token = fragment.get('token') || '';
    // A BC Parks sign-in after "Start transfer" lands here without the emailed link: go to Step 4
    // It comes from the user's own Cognito attributes, which the server does not check here, so it only shows
    // Step 4. The session ends when the user picks the BCSC sign-in, and Back to home leaves them signed in.
    if (!this.migrateId && !this.token && isMigrationId(sessionStorage.getItem(MIGRATION_CONFIRMED_KEY))) {
      this.view.set('ready');
      return;
    }
    if (!this.hasValidLink()) {
      this.showError(INVALID_LINK_ERROR);
      return;
    }
    this.checkStatus();
  }

  // Reads the link's status without changing it, so a used link skips the "Start transfer" step
  async checkStatus() {
    this.view.set('checking');
    this.errorMessage.set('');
    try {
      const result = await lastValueFrom(this.apiService.post('migrate/status', {
        migrateId: this.migrateId,
        token: this.token,
      }));
      switch (result.data?.status) {
        case 'pending':
          this.view.set('review');
          return;
        case 'completed':
          this.goHomeCompleted();
          return;
        case 'confirmed':
          // Already past the point of no return, so finish the confirmation and offer BCSC sign-in
          this.view.set('review');
          await this.confirmMigration();
          return;
        default:
          this.showError(CHECK_ERROR, true, true);
      }
    } catch (error) {
      this.showError(readApiError(error, CHECK_ERROR), isTransientError(error), true);
    }
  }

  retry() {
    this.moveFocusOnViewChange = true;
    if (this.retryStatus) {
      this.checkStatus();
    } else {
      this.confirmMigration();
    }
  }

  // Cancel on the review step, and Back to home after an error
  onCancel() {
    this.router.navigate(['/']);
  }

  // Start transfer. Also called on load for a link that was already confirmed.
  async confirmMigration(userAction = false) {
    if (this.view() === 'transferring' || !this.hasValidLink()) return;
    if (userAction) this.moveFocusOnViewChange = true;
    this.view.set('transferring');
    this.errorMessage.set('');
    try {
      const confirmation = await lastValueFrom(this.apiService.post('migrate/confirm', {
        migrateId: this.migrateId,
        token: this.token,
      }));
      // Keep the token out of the browser history once it is used
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      // The transfer finished after the page loaded
      if (confirmation.data?.status === 'completed') {
        this.goHomeCompleted();
        return;
      }
      await this.showFinalize();
    } catch (error) {
      this.showError(readApiError(error, CONFIRM_ERROR), isTransientError(error));
    }
  }

  // Step 4: the BCSC sign-in runs the confirmed transfer
  async onFinalizeWithBcsc() {
    await this.startBcscSignIn(true);
  }

  // After an error: a BCSC sign-in starts a new migration request when the old one can't continue
  async onRestartWithBcsc() {
    await this.startBcscSignIn(false);
  }

  private async startBcscSignIn(finalizing: boolean) {
    // An Email and password session must not be open when the BCSC sign-in returns
    if (this.authService.getCurrentUser()) {
      await this.authService.migrateLogout();
    }
    sessionStorage.removeItem(MIGRATION_CONFIRMED_KEY);
    // Only the finalize sign-in shows the transfer success message
    if (finalizing) {
      sessionStorage.setItem(MIGRATION_FINALIZING_KEY, 'true');
    } else {
      sessionStorage.removeItem(MIGRATION_FINALIZING_KEY);
    }
    this.authService.loginWithProvider('bcsc');
  }

  private hasValidLink(): boolean {
    return isMigrationId(this.migrateId) && TOKEN_REGEX.test(this.token);
  }

  // Step 4 right after Start transfer. The session's attributes still say the migration is pending, so end it now:
  // the BCSC sign-in runs the transfer.
  private async showFinalize() {
    await this.authService.migrateLogout();
    this.view.set('ready');
  }

  // A used link has nothing left to do, so send the user home
  private goHomeCompleted() {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    this.toastService.addMessage('Your account transfer is already complete.', 'Transfer complete', ToastTypes.INFO);
    this.router.navigate(['/']);
  }

  private showError(message: string, canRetry = false, retryStatus = false) {
    this.errorMessage.set(message);
    this.canRetry.set(canRetry);
    this.retryStatus = retryStatus;
    this.view.set('error');
  }
}
