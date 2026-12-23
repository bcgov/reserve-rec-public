import { Injectable, Injector, signal } from '@angular/core';
import { Amplify } from "aws-amplify";
import { ConfigService } from './config.service';
import { Hub, I18n } from 'aws-amplify/utils';
import { fetchAuthSession, signIn, signOut, signInWithRedirect, fetchUserAttributes, sendUserAttributeVerificationCode, updateUserAttributes, confirmUserAttribute } from 'aws-amplify/auth';
import { LoggerService } from './logger.service';
import { Router } from '@angular/router';
import { LoadingService } from './loading.service';
import { Constants } from '../constants';
import { ToastService, ToastTypes } from './toast.service';
import { FeatureFlagService } from './feature-flag.service';
import { MIGRATION_CONFIRMED_KEY, MIGRATION_FINALIZING_KEY, confirmedMigrationId } from '../migrate/migration.utils';
import { ServerTimeService, WaitingRoomService } from '@digitalspace/reserve-rec-shared/waiting-room';
import { toRoutePath } from '../utils/return-url-utils';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  public user = signal<any>(null); // Observable for user updates
  public session = signal(null);
  public redirectValues;
  jwtToken: any;
  private static readonly TOKEN_MIN_LIFE_MS = 60_000;
  private pendingRefresh: Promise<boolean> | null = null;

  constructor(
    private configService: ConfigService, 
    private loggerService: LoggerService, 
    private router: Router, 
    private loadingService: LoadingService,
    private toastService: ToastService,
    private serverTime: ServerTimeService,
    private injector: Injector)
    {}
    
  private get enableMigrations(): boolean {
    const featureFlagService = this.injector.get(FeatureFlagService);
    return featureFlagService.isEnabled('enableMigrations');
  }

  // Cognito appends its own full stop to a message that already ends in one.
  refusalMessage(error: string): string {
    const text = /^OAuthSignInException: PreSignUp failed with error (.+)$/s.exec(error)?.[1].trim().replace(/\.+$/, '');
    return text ? `${text}.` : '';
  }
    
  async init() {
    console.log('this.configService.config:', this.configService.config);
    if (this.configService.config.ENVIRONMENT === 'local' || !this.configService.config['COGNITO_REDIRECT_URI']) {
      this.redirectValues = 'http://localhost:4300';
    } else {
      this.redirectValues = this.configService.config['COGNITO_REDIRECT_URI'];
    }
    Amplify.configure({
      Auth: {
        Cognito: {
          userPoolId: this.configService.config['PUBLIC_USER_POOL_ID'],
          userPoolClientId: this.configService.config['PUBLIC_USER_POOL_CLIENT_ID'],
          identityPoolId: this.configService.config['PUBLIC_IDENTITY_POOL_ID'],
          loginWith: {
            oauth: {
              domain: this.configService.config['PUBLIC_USER_POOL_DOMAIN_URL'],
              scopes: ['openid', 'email', 'profile', 'aws.cognito.signin.user.admin'],
              redirectSignIn: [this.redirectValues],
              redirectSignOut: [this.redirectValues],
              responseType: 'code',
            }
          },
        },
      }
    });

    // Sign-up is verified by email only, but Amplify UI falls back to SMS wording when
    // Cognito's delivery medium is unknown; force the email wording.
    I18n.putVocabularies({
      en: {
        'We Texted You': 'We Emailed You',
        'Your code is on the way. To log in, enter the code we texted to': 'Your code is on the way. To log in, enter the code we emailed to',
      },
    });

    // When a redirect sign-in fails (e.g. the user cancels BCSC), Amplify can leave the
    // first token read waiting forever, which blocks app start. Read again once it fails.
    const redirectFailed = new Promise<void>((resolve) => {
      const stop = Hub.listen('auth', ({ payload }) => {
        if (payload.event === 'signInWithRedirect_failure') {
          stop();
          resolve();
        }
      });
    });
    await this.listenToAuthEvents();
    await Promise.race([this.checkIfSignedIn(), redirectFailed.then(() => this.checkIfSignedIn())]);
    if (this.user()) {
      await this.setRefresh();
    }
  }

  async signUp({
    username,
    password,
    email,
    phone_number
  }: {
    username: string;
    password: string;
    email: string;
    phone_number: string;
  }) {
    try {
      const { isSignUpComplete, userId, nextStep } = await this.signUp({
        username,
        password,
        email,
        phone_number
      });


      console.log('Sign-up successful:', userId);
      return { isSignUpComplete, userId, nextStep };
    } catch (error) {
      console.error('Error signing up:', error);
      throw error;
    }
  }

  private listenToAuthEvents() {
    Hub.listen('auth', async ({ payload }) => {
      switch (payload.event) {
        case 'signedIn': {
          // Show the app's loading overlay until the next page is ready, so the
          // login page doesn't sit there half-done in the meantime (#989).
          this.loadingService.addToFetchList(Constants.dataIds.SIGN_IN);
          try {
            const userAttributes = await fetchUserAttributes(); // Await the user attributes
            // setRefresh signs out and redirects when it gets no token; stop here so we don't navigate again.
            if (!(await this.setRefresh())) return;
            // Set the user only once the API token is ready: pages react to the user by calling
            // the API (Step 2 sends the confirmation email).
            this.updateUser(userAttributes);
            this.loggerService.info('User has signed in successfully.');

            // The BCSC sign-in after a confirmed migration runs the transfer (account migration).
            // A failed transfer refuses the sign-in, so reaching here means it finished.
            if (sessionStorage.getItem(MIGRATION_FINALIZING_KEY)) {
              sessionStorage.removeItem(MIGRATION_FINALIZING_KEY);
              if (this.isBcscUser()) {
                this.toastService.addMessage(
                  'Success! We have transferred your information to your BC Services Card account.',
                  '',
                  ToastTypes.SUCCESS
                );
              }
            }

            await this.navigateAfterSignIn(userAttributes);
          } catch (error) {
            // The login page shows nothing once signed in, so don't leave the
            // user there half signed in: sign out and say so (#989).
            this.loggerService.error(`Finishing sign-in failed: ${error}`);
            this.toastService.addMessage(Constants.loginIncompleteMessage, 'Login failed', ToastTypes.ERROR);
            await this.logout();
          } finally {
            this.loadingService.removeFromFetchList(Constants.dataIds.SIGN_IN);
          }
          break;
        }
        case 'signedOut': {
          this.loggerService.info('User has signed out successfully.');
          this.updateUser(null);
          this.session.set(null);
          break;
        }
        case 'tokenRefresh': {
          this.loggerService.info('Auth tokens have been refreshed.');
          break;
        }
        case 'tokenRefresh_failure': {
          this.loggerService.info('Failure while refreshing auth tokens.');
          break;
        }
        case 'signInWithRedirect': {
          this.loggerService.info('signInWithRedirect API has successfully been resolved.');
          break;
        }
        case 'signInWithRedirect_failure': {
          this.loggerService.error('Failure while trying to resolve signInWithRedirect API.');
          sessionStorage.removeItem(MIGRATION_FINALIZING_KEY);
          
          // Decode URI components in case Amplify/Cognito encoded the error URL query parameter
          let errorMessage = payload.data?.error ? `${payload.data?.error}` : Constants.bcscLoginIncompleteMessage;
          if (this.enableMigrations) {
            try {
              errorMessage = decodeURIComponent(errorMessage);
            } catch {
              // If decoding fails, errorMessage keeps its original value safely
            }

            // Flexible UUID extractor for both prefix styles without anchoring to strict line end
            const migrationId = 
              /\$BCPARKS_MIGRATION_REQUIRED:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(errorMessage)?.[1]
              || (errorMessage.includes('A BC Parks account with this email address already exists')
                ? /\$([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(errorMessage)?.[1]
                : undefined);

            if (migrationId) {
              // No toast: the transfer page's alert explains the refusal (account migration design).
              this.router.navigate(['/migrate'], {
                state: { migrateId: migrationId },
              });
              break;
            }

            this.toastService.addMessage(
              errorMessage.includes('PostConfirmation') || errorMessage.includes('PostAuthentication')
                ? 'We could not complete your account migration. Please try signing in again.'
                : this.refusalMessage(errorMessage.split('$')[0]) || Constants.bcscLoginIncompleteMessage,
              'Login failed',
              errorMessage.includes('A BC Parks account with this email address already exists')
                ? ToastTypes.WARNING
                : ToastTypes.ERROR
            );

          } else {
            this.toastService.addMessage(
              Constants.bcscLoginIncompleteMessage,
              'Login failed',
              ToastTypes.ERROR
            );
          }
          
          this.router.navigate(['/login']);
          break;
        }
      }
    });
  }


  /** Refreshes the session and schedules the next refresh at half the token's remaining life.
   *  Resolves false when it got no token and signed the user out. */
  async setRefresh(forceRefresh = false): Promise<boolean> {
    try {
      this.session.set(await fetchAuthSession({ forceRefresh: forceRefresh }));
      const accessToken = this.session()?.tokens?.accessToken;
      // Amplify returns no tokens rather than throwing once the refresh token expires
      if (!accessToken) {
        this.loggerService.info('Session expired. Logging out...');
        await this.logout();
        this.router.navigate(['/login']);
        return false;
      }
      this.jwtToken = accessToken.toString();
      const refreshInterval = this.msUntil(accessToken.payload.exp) / 2;
      if (refreshInterval > 0) {
        setTimeout(() => this.setRefresh(true), refreshInterval);
      }
      return true;
    } catch (error) {
      console.error('Error setting refresh token:', error);
      await this.logout(); // Log out on error
      this.router.navigate(['/login']); // Redirect to login
      return false;
    }
  }

  // Measured on server time: a fast device clock makes every token look expired and loops refreshes.
  private msUntil(expSeconds: number): number {
    return expSeconds * 1000 - this.serverTime.now().toMillis();
  }

  /** Access token with at least TOKEN_MIN_LIFE_MS left (background tabs throttle the scheduled
   *  refresh); null when signed out or the refresh logged the user out. */
  async getFreshToken(): Promise<string | null> {
    if (!this.jwtToken) {
      return null;
    }
    const exp = this.session()?.tokens?.accessToken?.payload?.exp;
    if (exp && this.msUntil(exp) > AuthService.TOKEN_MIN_LIFE_MS) {
      return this.jwtToken;
    }
    // Share one refresh between concurrent requests
    this.pendingRefresh ??= this.setRefresh(true).finally(() => (this.pendingRefresh = null));
    await this.pendingRefresh;
    return this.jwtToken || null;
  }

  //Use this to ensure signal gets cleared
  async logout() {
    await this.signOutAndClear();
    this.router.navigate(['/']);
  }

  // Where a fresh sign-in lands: Step 4 for a confirmed transfer, else the saved returnUrl, else home.
  async navigateAfterSignIn(userAttributes: Record<string, unknown>) {
    const returnUrl = sessionStorage.getItem('returnUrl');
    sessionStorage.removeItem('returnUrl');
    // A BC Parks user who already started the transfer must finish it with BCSC (account migration),
    // so send them to Step 4 instead of where they were going.
    const confirmedMigration = confirmedMigrationId(userAttributes);
    if (confirmedMigration) {
      sessionStorage.setItem(MIGRATION_CONFIRMED_KEY, confirmedMigration);
      await this.router.navigate(['/migration-confirm']);
    } else if (returnUrl) {
      await this.router.navigateByUrl(returnUrl);
    } else {
      await this.router.navigate(['/']);
    }
  }

  // Email and password sign-in outside the Amplify authenticator (account migration, Step 1).
  // Success fires the Hub signedIn event, which sets the user.
  signInWithPassword(username: string, password: string) {
    return signIn({ username, password });
  }

  // Use this to ensure signal gets cleared after a migration confirmation
  async migrateLogout() {
    await this.signOutAndClear();
  }

  private async signOutAndClear() {
    // The admission belongs to this user; left behind, the next account skips the waiting room and the API refuses its booking.
    this.injector.get(WaitingRoomService).clearAdmission();
    await signOut();
    this.updateUser(null);
    this.session.set(null);
    this.jwtToken = null;
    console.log('User logged out', this.user);
  }


  updateUser(user: any) {
    this.user.set(user); // update the signal anytime user changes
  }

  //Just use to confirm is user is logged
  getCurrentUser() {
    try {
      return this.user() || null;
    } catch (error) {
      this.loggerService.error(`Error fetching current user: ${error}`);
      return null;
    }
  }

  async checkIfSignedIn() {
    try {
      this.updateUser(await fetchUserAttributes()); //Fetch the attributes - Has all of the current user data plus the additional attributes
      this.session.set(await fetchAuthSession());
      this.jwtToken = this.session()?.credentials?.sessionToken;
    } catch (error) {
      console.log('User is not signed in:', error);
      // Clear authenticated user state
      this.updateUser(null);
      this.session.set(null);
    }
  }

  //Setup to match logic for admin. Gives opportunity to add BCeID in future.
  loginWithProvider(provider: string) {
    let idpName = '';
    if (provider === 'bcsc') idpName = 'BCSC';
    //else if (provider === 'bceid') idpName = 'BCEID';
    else return;
    // Use Amplify's signInWithRedirect method to initiate the OAuth flow instead of custom method
    signInWithRedirect({ provider: { custom: idpName } });
  }

  // Check if the user's email is verified
  async checkEmailVerification() {
    try {
      const attributes = await fetchUserAttributes();
      const isVerified = attributes.email_verified === 'true';
      return isVerified;
    } catch (error) {
      console.error('Error fetching attributes:', error);
      return false;
    }
  }

  /** Whether the user signed in with BC Services Card; BCSC-sourced name and address
   *  must not be edited here. */
  isBcscUser(): boolean {
    try {
      const payload: any = this.session()?.tokens?.idToken?.payload;
      const identities = payload?.identities;
      if (Array.isArray(identities) && identities.some((i: any) => `${i?.providerName}`.toUpperCase() === 'BCSC')) {
        return true;
      }
      // Fallback: federated usernames are prefixed with the IdP name (e.g. "BCSC_...").
      const username = `${payload?.['cognito:username'] || ''}`.toUpperCase();
      return username.startsWith('BCSC_') || username.startsWith('BCSC-');
    } catch {
      return false;
    }
  }

  /** Saves attribute changes to Cognito, then refreshes the user signal. */
  async updateUserProfile(attributes: Record<string, string>): Promise<void> {
    try {
      this.loadingService.addToFetchList(Constants.dataIds.USER_UPDATE);
      await updateUserAttributes({ userAttributes: attributes });
      
      // Force Cognito to issue new tokens, which invokes the Pre Token Generation trigger
      // so any changes to a user's session is updated to DynamoDB right away
      const refreshedSession = await fetchAuthSession({ forceRefresh: true });
      this.session.set(refreshedSession);
      this.jwtToken = refreshedSession.tokens?.accessToken?.toString();
      
      this.updateUser(await fetchUserAttributes());
    } catch (error) {
      console.error("Error with updating user profile: ", error)
      throw error;
    } finally {
      this.loadingService.removeFromFetchList(Constants.dataIds.USER_UPDATE);
    }
  }

  // Resend the verification code to the user's email
  async handleResendAttributeCodeToEmail() {
    try {
      const output = await sendUserAttributeVerificationCode({
        userAttributeKey: 'email'
      });
      console.log('Verification code resent successfully', output);
    } catch (error) {
      console.error('Error resending attribute code:', error);
    }
  }

  // Submit activation code
  async handleConfirmAttributeCode(code: string) {
    try {
      await confirmUserAttribute({
        userAttributeKey: 'email',
        confirmationCode: code
      });
      console.log('Email attribute verified successfully');
      return true
    } catch (error) {
      console.error('Error verifying email attribute code:', error);
      throw error;
    }
  }
}
