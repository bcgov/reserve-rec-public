import { AfterViewChecked, AfterViewInit, ChangeDetectorRef, Component, ElementRef, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AmplifyAuthenticatorModule, AuthenticatorService } from '@aws-amplify/ui-angular';
import { AuthService } from '../services/auth.service';
import { TypeaheadModule } from 'ngx-bootstrap/typeahead';
import { AuthValidationService, SignUpValidationErrors } from '../services/auth-validation.service';
import {
  signIn,
  signUp,
  confirmSignUp,
  resetPassword,
  confirmResetPassword,
} from 'aws-amplify/auth';

import { ActivatedRoute, Router } from '@angular/router';
import { Constants } from '../constants';
import { allCountriesPicklist, allProvinces, allProvincesPickList, getCountryCodeFromName } from '../utils/address-utils';
import { FormsModule } from '@angular/forms';


@Component({
    selector: 'app-login',
    imports: [CommonModule, AmplifyAuthenticatorModule, TypeaheadModule, FormsModule],
    // The root AuthenticatorService keeps the services and form config from the
    // first visit: after a sign-out its machine skips INIT, so a second visit
    // gets a form wired to the destroyed component (#1031). One per visit.
    providers: [AuthenticatorService],
    templateUrl: './login.component.html',
    styleUrl: './login.component.scss'
})

export class LoginComponent implements OnInit, AfterViewInit, AfterViewChecked {
  showAmplifyAuth = false;
  authKey = Date.now();
  initialState: 'signIn' | 'signUp' | 'forgotPassword' = 'signIn';

  loginReason: string | null = null;
  bcscRetry = false;
  readonly bcscRetryMessage = Constants.bcscLoginIncompleteMessage;

  // Error message variables to display under each html input field
  emailError = '';
  passwordError = '';
  confirmPasswordError = '';
  givenNameError = '';
  familyNameError = '';
  mobilePhoneError = '';
  homePhoneError = '';
  streetAddressError = '';
  cityError = '';
  provinceError = '';
  postalCodeError = '';
  countryError = '';
  vehicleProvinceError = '';
  summaryError = ''; // Track summary error message for display
  
  countrySearch = '';
  provinceSearch = '';
  vehicleProvinceSearch = '';
  selectedCountryCode: string | undefined;
  selectedVehicleProvinceCode: string | undefined;

  // Placeholders are a single space to suppress Amplify's default placeholder,
  // which just repeats the label.
  formFields = {
    signUp: {
      email: { placeholder: ' ' },
      password: { placeholder: ' ' },
      confirm_password: { placeholder: ' ' },
    },
  };

  // Set on the first Create Account press. Amplify re-runs the validators on
  // every keystroke, so nothing is flagged before then: validating earlier
  // paints the form red while the user is still typing it in, and leaves the
  // Create Account button disabled from the moment the page opens (#685).
  private submitAttempted = false;
  private signUpForm: HTMLFormElement | null = null;

  // A duplicate account is only detectable at submit, so the message has to be
  // held and replayed through the validator to land on the email field. It is
  // dropped as soon as a different address is typed.
  private takenEmail = '';

  // Error-property name -> the label the user sees, for both the summary and
  // the "invalid fields" message. One map so the two can't drift apart.
  private readonly fieldLabels: Record<string, string> = {
    emailError: 'Email',
    passwordError: 'Password',
    confirmPasswordError: 'Confirm Password',
    givenNameError: 'Given Name',
    familyNameError: 'Family Name',
    mobilePhoneError: 'Mobile Phone Number',
    homePhoneError: 'Home Phone Number',
    streetAddressError: 'Street Address',
    cityError: 'City',
    provinceError: 'Province',
    postalCodeError: 'Postal Code',
    countryError: 'Country',
    vehicleProvinceError: 'Vehicle registration province or state',
  };

  // Sign-up failures a user can act on. Anything unlisted keeps the generic
  // message so Cognito's pool/client detail stays out of the UI (#628).
  private static readonly SIGN_UP_ERRORS: Record<string, string> = {
    UsernameExistsException:
      'An account with this email address already exists. Sign in instead, or reset your password.',
    InvalidPasswordException:
      'That password does not meet the requirements listed above.',
    InvalidParameterException:
      'Some of the details entered are not valid. Check the fields above and try again.',
    TooManyRequestsException: 'Too many attempts. Wait a moment and try again.',
    LimitExceededException: 'Too many attempts. Wait a moment and try again.',
  };

  private static readonly SIGN_UP_GENERIC_ERROR =
    'We could not create your account. Please check your details and try again.';

  // Password reset failures a user can act on. Blaming the code for all of them
  // sent people with a weak password round in circles (#1111).
  private static readonly RESET_ERRORS: Record<string, string> = {
    InvalidPasswordException: 'That password does not meet the requirements listed above.',
    CodeMismatchException:
      'That code is not valid or has expired. Check the code or request a new one.',
    ExpiredCodeException:
      'That code is not valid or has expired. Check the code or request a new one.',
    TooManyFailedAttemptsException: 'Too many attempts. Wait a moment and try again.',
    TooManyRequestsException: 'Too many attempts. Wait a moment and try again.',
    LimitExceededException: 'Too many attempts. Wait a moment and try again.',
  };

  private static readonly RESET_GENERIC_ERROR =
    'We could not reset your password. Please try again.';

  private clearAllErrors(): void {
    this.emailError = '';
    this.passwordError = '';
    this.confirmPasswordError = '';
    this.givenNameError = '';
    this.familyNameError = '';
    this.mobilePhoneError = '';
    this.homePhoneError = '';
    this.streetAddressError = '';
    this.cityError = '';
    this.provinceError = '';
    this.postalCodeError = '';
    this.countryError = '';
    this.vehicleProvinceError = '';
    this.summaryError = '';
    this.takenEmail = '';
  }

  // The summary was computed and thrown away, so the alert never rendered and
  // every field error had to be found by scrolling the form (#685).
  private updateErrorSummary(): void {
    const errors = this as unknown as Record<string, string>;
    const invalid = Object.keys(this.fieldLabels).filter(key => errors[key]);

    this.summaryError = invalid.length
      ? `Please fix the following before continuing: ${invalid.map(key => this.fieldLabels[key]).join(', ')}.`
      : '';
  }

  // Amplify surfaces the raw Cognito error in the authenticator's alert, which
  // leaked infrastructure detail to end users — e.g. "User pool client
  // <id> does not exist." (#628). Wrapping the handlers keeps Cognito's own
  // wording out of the UI: users get an actionable generic message, and the
  // original error is still logged for debugging.
  public services = {
    handleSignIn: (input: Parameters<typeof signIn>[0]) =>
      this.withGenericError(() => signIn(input),
        'We could not sign you in. Check your email and password and try again.'),

    handleSignUp: async (input: Parameters<typeof signUp>[0]) => {
      this.clearAllErrors();

      const email = input.username ?? '';
      const errors = this.showErrors(
        email,
        input.password ?? '',
        (input.options?.userAttributes ?? {}) as Record<string, unknown>
      );

      const errorEntries = Object.entries(errors).filter(([, message]) => message);
      if (errorEntries.length) {
        const invalidFields = errorEntries.map(([key]) => this.fieldLabels[key]).join(', ');
        throw new Error(`Invalid fields: ${invalidFields}`);
      }

      try {
        const attributes = input.options?.userAttributes;
        const countryCode = getCountryCodeFromName(attributes?.['custom:country']);
        return await signUp({
          ...input,
          options: {
            ...input.options,
            userAttributes: { ...attributes, 'custom:country': countryCode },
          },
        });
      } catch (error) {
        this.failSignUp(error, email);
      }
    },

    // The only hook that can put a message on Amplify's own email, password and
    // confirm password fields, which the sign-up slot renders as one block. It
    // runs on every change and on submit, so a field named here is reported
    // under that field rather than in a list at the foot of the form (#685).
    validateCustomSignUp: async (
      formData: Record<string, string>,
      touchData: Record<string, boolean>,
    ) => {
      if (!this.submitAttempted) {
        return null;
      }

      const email = formData?.['email'] ?? '';
      const password = formData?.['password'] ?? '';
      const confirmPassword = formData?.['confirm_password'] ?? '';

      // Every field is checked on each pass, so one press of Create Account
      // reports the whole form rather than revealing the address fields only
      // once the credentials above them are fixed.
      this.showErrors(email, password, formData);

      if (!this.emailError && this.takenEmail && email === this.takenEmail) {
        this.emailError = LoginComponent.SIGN_UP_ERRORS['UsernameExistsException'];
      }

      const errors: Record<string, string> = {};
      if (this.emailError) {
        errors['email'] = this.emailError;
      }

      // A password Amplify has never seen focus gets no message from its own
      // validator, so a straight-to-submit blank one needs covering here.
      // Anything it does report is left to it, to keep to one message.
      if (this.passwordError && !touchData?.['password']) {
        errors['password'] = this.passwordError;
      }

      // confirm_password never reaches handleSignUp: Amplify strips it from the
      // sign-up input because it is not a Cognito attribute. Its own check only
      // fires on a mismatch, so without the blank case an account goes through
      // on a single typed password.
      this.confirmPasswordError = !confirmPassword.trim()
        ? 'Please confirm your password.'
        : password !== confirmPassword
          ? 'Passwords do not match.'
          : '';
      if (this.confirmPasswordError) {
        errors['confirm_password'] = this.confirmPasswordError;
      }

      this.updateErrorSummary();

      // Only the three above are Amplify's to render, but the submit still has
      // to be stopped when an address field is bad. Naming a key Amplify does
      // not render blocks it here, so handleSignUp's guard never fires and its
      // "Invalid fields" alert no longer doubles up on the summary (#834).
      if (this.summaryError) {
        errors['bcparks_form'] = this.summaryError;
      }

      return Object.keys(errors).length ? errors : null;
    },

    handleConfirmSignUp: (input: Parameters<typeof confirmSignUp>[0]) =>
      this.withGenericError(() => confirmSignUp(input),
        'We could not confirm your account. Check the code and try again.'),

    handleForgotPassword: (input: Parameters<typeof resetPassword>[0]) =>
      this.withGenericError(() => resetPassword(input),
        'We could not start a password reset. Please try again.'),

    handleForgotPasswordSubmit: (input: Parameters<typeof confirmResetPassword>[0]) =>
      this.withGenericError(() => confirmResetPassword(input),
        LoginComponent.RESET_GENERIC_ERROR, LoginComponent.RESET_ERRORS),
  };

  // One place that turns the form's raw values into validation messages on the
  // component, so the submit path and the live checks can't disagree.
  private showErrors(
    email: string,
    password: string,
    attributes: Record<string, unknown>
  ): SignUpValidationErrors & { vehicleProvinceError: string } {
    const value = (key: string) => String(attributes[key] ?? '');
    const errors = {
      ...this.validationService.validateSignUp({
        email,
        password,
        givenName: value('given_name'),
        familyName: value('family_name'),
        mobilePhone: value('custom:mobilePhone'),
        homePhone: value('custom:secondaryNumber'),
        streetAddress: value('custom:streetAddress'),
        city: value('custom:city'),
        province: value('custom:province'),
        postalCode: value('custom:postalCode'),
        country: value('custom:country'),
      }),
      vehicleProvinceError: this.vehicleProvinceSearch.trim() && !this.selectedVehicleProvinceCode
        ? 'Select a province or state from the list.'
        : '',
    };

    Object.entries(errors).forEach(([key, message]) => {
      (this as unknown as Record<string, string>)[key] = message;
    });
    this.updateErrorSummary();

    return errors;
  }

  // Every trigger refusal arrives under the same exception name, so only the
  // message says which field to fix.
  private static refusalMessage(error: unknown): string {
    const raw = String((error as { message?: string })?.message ?? '');
    // Cognito appends its own full stop to a message that already ends in one.
    const text = /^PreSignUp failed with error (.+)$/s.exec(raw)?.[1].trim().replace(/\.+$/, '');
    return text ? `${text}.` : '';
  }

  // Cognito only reports a duplicate account (including an alias of an
  // existing address) at submit, and the generic wrapper turned that into an
  // unactionable message at the foot of the form (#685). Amplify v6 errors
  // carry `name`, not `code` — matching on `code` silently matches nothing.
  private failSignUp(error: unknown, email = ''): never {
    console.error('Auth error:', error);
    const name = (error as { name?: string })?.name ?? '';
    const message =
      LoginComponent.refusalMessage(error) ||
      (LoginComponent.SIGN_UP_ERRORS[name] ?? LoginComponent.SIGN_UP_GENERIC_ERROR);

    if (name === 'UsernameExistsException') {
      this.emailError = message;
      this.takenEmail = email;
      this.updateErrorSummary();
      // Re-runs the validators so the message lands on the email field itself,
      // not only in the error line under the credentials.
      this.authenticator.updateForm({ name: 'email', value: email });
    }

    throw new Error(message);
  }

  private async withGenericError<T>(
    run: () => Promise<T>,
    message: string,
    messagesByName: Record<string, string> = {}
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      console.error('Auth error:', error);
      const name = (error as { name?: string })?.name ?? '';
      throw new Error(messagesByName[name] ?? message);
    }
  }

  constructor(
    private authService: AuthService,
    private route: ActivatedRoute,
    private router: Router,
    private authenticator: AuthenticatorService,
    private validationService: AuthValidationService,
    private el: ElementRef<HTMLElement>,
    private cdr: ChangeDetectorRef
  ) {}
  currentDate = '';

  public allCountriesPicklist = allCountriesPicklist
  public allProvincesPicklist = allProvincesPickList

  filterProv: typeof allProvinces = [];

  private updateProvinceOptions(country: string | null): void {
    this.filterProv = country
      ? allProvinces.filter(prov => prov.parent === country)
      : [];
    this.cdr.detectChanges();
  }

  onCountryChange(countryCode: string | null): void {
    const code = getCountryCodeFromName(countryCode);
    if (code !== this.selectedCountryCode) {
      this.provinceSearch = '';
      this.authenticator.updateForm({ name: 'custom:province', value: '' });
    }
    this.selectedCountryCode = code;
    this.updateProvinceOptions(code ?? null);
    this.provinceError = '';
    this.updateErrorSummary();
  }

  onCountryInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.onCountryChange(getCountryCodeFromName(value) ?? null);
  }

  onVehicleProvinceInput(event: Event): void {
    event.stopPropagation();
    const value = (event.target as HTMLInputElement).value;
    const selected = allProvincesPickList.find(item => item.value === this.selectedVehicleProvinceCode);
    if (value !== selected?.display) {
      this.selectedVehicleProvinceCode = undefined;
      this.authenticator.updateForm({ name: 'custom:vehicleRegLocale', value: '' });
    }
  }

  onCountrySelected(countryCode: string): void {
    this.onCountryChange(countryCode);
    const country = allCountriesPicklist.find(item => item.value === countryCode);
    if (country) {
      this.countryError = '';
      this.updateErrorSummary();
      this.authenticator.updateForm({ name: 'custom:country', value: country.display });
    }
  }

  onVehicleRegProvinceSelected(provinceCode: string): void {
    const province = allProvincesPickList.find(item => item.value === provinceCode);
    if (province) {
      this.selectedVehicleProvinceCode = province.value;
      this.vehicleProvinceSearch = province.display;
      this.vehicleProvinceError = '';
      this.updateErrorSummary();
      this.authenticator.updateForm({ name: 'custom:vehicleRegLocale', value: province.value });
    }
  }

  ngAfterViewInit(): void {
    // Capture phase, on our own element: the machine reads submitAttempted
    // while validating, and Amplify's handler on the form itself would
    // otherwise get there first on the very first press.
    this.el.nativeElement.addEventListener(
      'submit',
      () => { this.submitAttempted = true; },
      true
    );
  }

  ngAfterViewChecked(): void {
    const form = this.el.nativeElement.querySelector<HTMLFormElement>('amplify-sign-up form');
    if (form === this.signUpForm) {
      return;
    }
    this.signUpForm = form;
    if (form) {
      // The browser's own check refuses the submit and only moves focus to the
      // first bad field, so handleSignUp never runs and the user is left with
      // no message at all. This form reports its own errors (#685).
      form.noValidate = true;
    }
  }

  ngOnInit() {
    // Force authenticator reset by updating key
    this.authKey = Date.now();
    this.loginReason = this.route.snapshot.queryParamMap.get('reason');
    this.bcscRetry = this.route.snapshot.queryParamMap.get('bcsc') === 'retry';
    if (this.loginReason === 'migration') {
      this.showAmplifyAuth = true;
      // "Forgot your password?" on the account transfer page opens the reset form
      this.initialState = this.route.snapshot.queryParamMap.get('view') === 'forgotPassword'
        ? 'forgotPassword'
        : 'signIn';
    }

    const now = new Date();
    const options: Intl.DateTimeFormatOptions = { month: 'short', day: '2-digit', year: 'numeric' };
    this.currentDate = new Intl.DateTimeFormat('en-US', options).format(now).replace(',', '').replace(' ', '-');
  }

  get user() {
    return this.authService.user(); // Directly bind to the signal
  }

  get isFormInvalid(): boolean {
    return !!this.summaryError;
  }

  logCurrentDate() {
    console.log('Current Date:', this.currentDate);
  }
  
  onLogin(provider: string) {
    this.authService.loginWithProvider(provider);
  }
  
  async showBCParksLogin() {
    if (await this.leaveIfSignedIn()) return;
    this.submitAttempted = false;
    this.initialState = 'signIn';
    this.showAmplifyAuth = true;
    this.authenticator.toSignIn();
  }

  async showBCParksSignUp() {
    if (await this.leaveIfSignedIn()) return;
    this.submitAttempted = false;
    this.initialState = 'signUp';
    this.showAmplifyAuth = true;
    this.authenticator.toSignUp();
  }
  
  // A sign-in from another tab after this page loaded leaves the authenticator
  // with nothing to show but a Sign Out button. Go to the landing page (#796).
  private async leaveIfSignedIn(): Promise<boolean> {
    await this.authService.checkIfSignedIn();
    if (!this.authService.user()) return false;
    // Same follow-up as app start: swap in the access token the API expects.
    await this.authService.setRefresh();
    this.router.navigate(['/']);
    return true;
  }

  goBack() {
    this.submitAttempted = false;
    this.loginReason = null;
    this.showAmplifyAuth = false;
  }

  // Blur validation methods for real-time field validation
  validateGivenName(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.givenNameError = this.validationService.validateName(input, 'Given name');
    this.updateErrorSummary();
  }

  validateFamilyName(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.familyNameError = this.validationService.validateName(input, 'Surname');
    this.updateErrorSummary();
  }

  validateMobilePhone(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.mobilePhoneError = this.validationService.validateMobilePhone(input);
    this.updateErrorSummary();
  }

  validateHomePhone(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.homePhoneError = this.validationService.validatePhoneNumber(input, 'Home phone');
    this.updateErrorSummary();
  }

  validateStreetAddress(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.streetAddressError = this.validationService.validateStreetAddress(input);
    this.updateErrorSummary();
  }

  validateCity(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.cityError = this.validationService.validateCity(input);
    this.updateErrorSummary();
  }

  validateProvince(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.provinceError = this.validationService.validateProvince(input, this.selectedCountryCode ?? '');
    this.updateErrorSummary();
  }

  validatePostalCode(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.postalCodeError = this.validationService.validatePostalCode(input);
    this.updateErrorSummary();
  }

  validateCountry(event: Event): void {
    const input = (event.target as HTMLInputElement).value;
    this.countryError = this.validationService.validateCountry(input);
    this.updateErrorSummary();
  }
}
