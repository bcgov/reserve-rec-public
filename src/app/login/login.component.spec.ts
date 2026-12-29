import { ComponentFixture, TestBed } from '@angular/core/testing';

import { LoginComponent } from './login.component';
import { ConfigService } from '../services/config.service';
import { provideToastr } from 'ngx-toastr';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { AuthenticatorService } from '@aws-amplify/ui-angular';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [ConfigService, provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideToastr()]
    })
      .compileComponents();

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // #1031: a shared authenticator kept the first visit's handlers after sign-out.
  it('gives each visit its own authenticator', () => {
    const second = TestBed.createComponent(LoginComponent);
    expect(second.debugElement.injector.get(AuthenticatorService))
      .not.toBe(fixture.debugElement.injector.get(AuthenticatorService));
  });

  // #796: a session started in another tab after this page loaded.
  describe('opening the email form while signed in elsewhere', () => {
    let navigations: any[];
    let refreshes: number;

    function signedInElsewhere(signedIn: boolean) {
      const authService = TestBed.inject(AuthService);
      authService.checkIfSignedIn = async () => authService.user.set(signedIn ? { sub: 'sub-1' } : null);
      refreshes = 0;
      authService.setRefresh = async () => { refreshes++; return true; };
      navigations = [];
      TestBed.inject(Router).navigate = async (commands: any[]) => { navigations.push(commands); return true; };
    }

    (['showBCParksLogin', 'showBCParksSignUp'] as const).forEach(open => {
      it(`${open} goes to the landing page instead of the form`, async () => {
        signedInElsewhere(true);

        await component[open]();

        expect(navigations).toEqual([['/']]);
        expect(component.showAmplifyAuth).toBe(false);
        expect(refreshes).toBe(1);
      });

      it(`${open} shows the form when there is no session`, async () => {
        signedInElsewhere(false);

        await component[open]();

        expect(navigations).toEqual([]);
        expect(component.showAmplifyAuth).toBe(true);
        expect(refreshes).toBe(0);
      });
    });
  });

  describe('BC Services Card retry notice', () => {
    const MESSAGE = 'Your BC Services Card login did not finish. Please try again.';
    const render = (params: Record<string, string>) => {
      Object.defineProperty(TestBed.inject(ActivatedRoute).snapshot, 'queryParamMap', {
        value: convertToParamMap(params),
        configurable: true,
      });
      fixture = TestBed.createComponent(LoginComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };

    it('opens the email sign-in form directly for the migration prompt', () => {
      const content = render({ reason: 'migration' });

      expect(component.showAmplifyAuth).toBe(true);
      expect(content.textContent).toContain('Sign in to your BC Parks account');
      expect(content.textContent).toContain('BC Parks account you want to migrate');
    });

    it('opens the password reset form from the account transfer page', () => {
      render({ reason: 'migration', view: 'forgotPassword' });

      expect(component.showAmplifyAuth).toBe(true);
      expect(component.initialState).toBe('forgotPassword');
    });

    it('is shown as an alert with ?bcsc=retry', () => {
      const alert = render({ bcsc: 'retry' }).querySelector('[role="alert"]');

      expect(alert?.textContent?.trim()).toBe(MESSAGE);
    });

    it('is not shown without the param', () => {
      expect(render({}).textContent).not.toContain(MESSAGE);
    });

    it('is not shown for other values', () => {
      expect(render({ bcsc: 'other' }).textContent).not.toContain(MESSAGE);
    });
  });

  // #628: Cognito's own errors named the user pool client in the sign-in alert.
  // Every wrapped handler must replace the raw error with a generic message.
  describe('auth errors are not surfaced verbatim', () => {
    const RAW = 'User pool client 1a0cfcigjl0c1esdeihuqnl9vu does not exist.';

    const handlers: (keyof LoginComponent['services'])[] = [
      'handleSignIn',
      'handleSignUp',
      'handleConfirmSignUp',
      'handleForgotPassword',
      'handleForgotPasswordSubmit',
    ];

    handlers.forEach(name => {
      it(`${name} replaces the underlying error`, async () => {
        spyOn(console, 'error');
        // Force the wrapped call to fail the way Cognito would.
        spyOn<any>(component, 'withGenericError').and.callThrough();
        const thrown = await (component.services[name] as any)({})
          .then(() => null, (e: Error) => e);

        expect(thrown).toBeTruthy();
        expect(thrown.message).not.toContain('User pool client');
        expect(thrown.message).not.toContain('1a0cfcigjl0c1esdeihuqnl9vu');
        expect(thrown.message.length).toBeGreaterThan(0);
      });
    });

    it('logs the original error for debugging', async () => {
      const spy = spyOn(console, 'error');
      await (component.services.handleSignIn as any)({}).catch(() => undefined);

      expect(spy).toHaveBeenCalled();
      expect(spy.calls.mostRecent().args[0]).toBe('Auth error:');
    });

    it('does not leak the raw message when Cognito names the pool client', async () => {
      spyOn(console, 'error');
      const failing = () => Promise.reject(new Error(RAW));
      const thrown = await (component as any)
        .withGenericError(failing, 'Generic message.')
        .then(() => null, (e: Error) => e);

      expect(thrown.message).toBe('Generic message.');
    });
  });
  // #685: the browser's own constraint check refused the submit and only moved
  // focus to the first bad field, so handleSignUp never ran and no message was
  // ever shown. The form has to report its own errors.
  describe('sign-up field errors are reachable', () => {
    it('turns off native validation on the sign-up form', () => {
      const form = document.createElement('form');
      const host: HTMLElement = fixture.nativeElement;
      spyOn(host, 'querySelector').and.returnValue(form as any);

      component.ngAfterViewChecked();

      expect(form.noValidate).toBeTrue();
    });

    it('reports a blank password instead of failing silently', async () => {
      spyOn(console, 'error');
      const thrown = await (component.services.handleSignUp as any)({
        username: 'someone@example.com',
        password: '',
      }).then(() => null, (e: Error) => e);

      expect(component.passwordError).toBe('Password is required');
      expect(thrown.message).toContain('Password');
    });

    // The only hook that can put a message on Amplify's own email, password and
    // confirm password fields; anything it names is rendered under that field.
    describe('validateCustomSignUp', () => {
      const validate = (formData: Record<string, string>, touched: Record<string, boolean> = {}) =>
        (component.services as any).validateCustomSignUp(formData, touched);

      const filled = {
        email: 'someone@example.com',
        password: 'Passw0rd!',
        confirm_password: 'Passw0rd!',
        given_name: 'Sam',
        family_name: 'Park',
        'custom:mobilePhone': '2505550123',
        'custom:streetAddress': '1 Main St',
        'custom:city': 'Victoria',
        'custom:province': 'British Columbia',
        'custom:postalCode': 'V8W 9V1',
        'custom:country': 'Canada',
      };

      it('stays quiet until the first submit', async () => {
        expect(await validate({ email: '', password: '', confirm_password: '' })).toBeNull();
      });

      describe('once Create Account has been pressed', () => {
        beforeEach(() => {
          fixture.nativeElement.dispatchEvent(new Event('submit', { bubbles: true }));
        });

        it('names the email field when it is blank', async () => {
          const errors = await validate({ ...filled, email: '' });

          expect(errors.email).toBe('Email is required');
          expect(component.summaryError).toContain('Email');
        });

        it('names the email field when the address is malformed', async () => {
          expect((await validate({ ...filled, email: 'notanemail' })).email)
            .toBe('Please enter a valid email address');
        });

        // Amplify's own password validator returns nothing for a field that has
        // never had focus, so a straight-to-submit blank password needs covering.
        it('names an untouched blank password', async () => {
          expect((await validate({ ...filled, password: '', confirm_password: '' })).password)
            .toBe('Password is required');
        });

        it('leaves a touched password to Amplify', async () => {
          const errors = await validate({ ...filled, password: '', confirm_password: '' }, { password: true });

          expect(errors.password).toBeUndefined();
        });

        it('rejects a blank confirmation', async () => {
          expect((await validate({ ...filled, confirm_password: '' })).confirm_password)
            .toBe('Please confirm your password.');
        });

        it('rejects a mismatch', async () => {
          expect((await validate({ ...filled, confirm_password: 'Passw0rd?' })).confirm_password)
            .toBe('Passwords do not match.');
        });

        it('accepts a complete set of credentials', async () => {
          expect(await validate(filled)).toBeNull();
        });

        // #834: the submit used to get through to handleSignUp, whose thrown
        // "Invalid fields" alert then sat under the summary saying the same
        // thing. Blocking here keeps it to one message.
        it('blocks the submit when only an address field is bad', async () => {
          const errors = await validate({ ...filled, 'custom:city': '' });

          expect(errors).not.toBeNull();
          expect(component.summaryError).toContain('City');
        });

        it('allows a blank province only for a country without subdivisions', async () => {
          expect(await validate({ ...filled, 'custom:country': 'Anguilla', 'custom:province': '' })).toBeNull();
          expect(await validate({ ...filled, 'custom:country': 'Canada', 'custom:province': '' })).not.toBeNull();
          expect(component.provinceError).toBe('Province is required');
        });
      });
    });

    it('clears the address province and error when the country changes or is edited', () => {
      component.onCountryChange('CA');
      component.provinceSearch = 'CA-BC';
      component.provinceError = 'Province is required';
      component.onCountryChange('AI');
      expect(component.provinceSearch).toBe('');
      expect(component.provinceError).toBe('');
      expect(component.filterProv.length).toBe(0);

      component.onCountryChange('CA');
      const input = document.createElement('input');
      input.value = 'Can';
      input.addEventListener('input', event => component.onCountryInput(event));
      input.dispatchEvent(new Event('input'));
      expect(component.filterProv.length).toBe(0);
    });

    it('saves the selected vehicle ISO code without changing the address province', () => {
      const updateForm = jasmine.createSpy('updateForm');
      spyOnProperty(fixture.debugElement.injector.get(AuthenticatorService), 'updateForm', 'get').and.returnValue(updateForm);
      component.onCountryChange('CA');
      component.provinceSearch = 'CA-BC';
      updateForm.calls.reset();

      component.onVehicleRegProvinceSelected('US-WA');

      expect(updateForm).toHaveBeenCalledOnceWith({ name: 'custom:vehicleRegLocale', value: 'US-WA' });
      expect(component.provinceSearch).toBe('CA-BC');
      expect(component.filterProv.some(prov => prov.code === 'CA-BC')).toBeTrue();
      expect(component.vehicleProvinceSearch).toContain('Washington');

      const input = document.createElement('input');
      input.value = 'Wash';
      input.addEventListener('input', event => component.onVehicleProvinceInput(event));
      input.dispatchEvent(new Event('input'));
      expect(updateForm.calls.mostRecent().args[0]).toEqual({ name: 'custom:vehicleRegLocale', value: '' });
      expect(component.provinceSearch).toBe('CA-BC');
    });

    it('includes the vehicle ISO code in the submitted sign-up form data', async () => {
      spyOn(TestBed.inject(AuthService), 'checkIfSignedIn').and.resolveTo();
      await component.showBCParksSignUp();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const input = fixture.nativeElement.querySelector('#vehicleProvinceSelect') as HTMLInputElement;
      input.focus();
      input.value = 'British Columbia (Can';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await fixture.whenStable();
      fixture.detectChanges();
      const option = fixture.nativeElement.querySelector('typeahead-container button.dropdown-item') as HTMLButtonElement;
      expect(option.textContent).toContain('British Columbia');
      option.click();
      await fixture.whenStable();
      fixture.detectChanges();

      const form = fixture.nativeElement.querySelector('amplify-sign-up form') as HTMLFormElement;
      expect(form).not.toBeNull();
      expect(new FormData(form).get('custom:vehicleRegLocale')).toBe('CA-BC');
    });

    it('rejects vehicle search text that was not selected', async () => {
      component.vehicleProvinceSearch = 'Wash';
      fixture.nativeElement.dispatchEvent(new Event('submit', { bubbles: true }));
      const errors = await component.services.validateCustomSignUp({
        email: 'someone@example.com', password: 'Passw0rd!', confirm_password: 'Passw0rd!',
        given_name: 'Sam', family_name: 'Park', 'custom:mobilePhone': '2505550123',
        'custom:streetAddress': '1 Main St', 'custom:city': 'Victoria',
        'custom:province': 'CA-BC', 'custom:postalCode': 'V8W 9V1', 'custom:country': 'CA',
      }, {});

      expect(errors).not.toBeNull();
      expect(component.vehicleProvinceError).toContain('Select a province');
    });
  });

  // #685: a duplicate account is only detectable at submit, and the generic
  // wrapper reduced it to an unactionable message at the foot of the form.
  describe('sign-up failures name the field to change', () => {
    const fail = (error: unknown) => {
      try {
        (component as any).failSignUp(error);
        return null;
      } catch (e) {
        return e as Error;
      }
    };

    beforeEach(() => spyOn(console, 'error'));

    it('puts an existing account on the email field', () => {
      const thrown = fail({ name: 'UsernameExistsException' });

      expect(component.emailError).toContain('already exists');
      expect(thrown?.message).toContain('already exists');
    });

    // Cognito only reports the clash at submit, so the message has to survive
    // the next validation pass to stay on the field the user has to change.
    it('keeps the message on the email field until the address changes', async () => {
      try {
        (component as any).failSignUp({ name: 'UsernameExistsException' }, 'taken@example.com');
      } catch { /* expected */ }
      fixture.nativeElement.dispatchEvent(new Event('submit', { bubbles: true }));

      const complete = {
        password: 'Passw0rd!', confirm_password: 'Passw0rd!',
        given_name: 'Test', family_name: 'User',
        'custom:streetAddress': '123 Main St', 'custom:city': 'Victoria',
        'custom:province': 'BC', 'custom:postalCode': 'V8W9V1',
        'custom:country': 'Canada', 'custom:mobilePhone': '+12505551234',
      };
      const validate = (email: string) =>
        (component.services as any).validateCustomSignUp({ ...complete, email }, {});

      expect((await validate('taken@example.com')).email).toContain('already exists');
      expect(await validate('someone.else@example.com')).toBeNull();
    });

    it('lists the email field in the summary', () => {
      fail({ name: 'UsernameExistsException' });

      expect(component.summaryError).toContain('Email');
    });

    it('keeps the generic message for an unmapped failure', () => {
      const thrown = fail({ name: 'InternalErrorException' });

      expect(thrown?.message).toBe(
        'We could not create your account. Please check your details and try again.'
      );
      expect(component.emailError).toBe('');
    });

    it('matches on name, not the SDK v2 code field', () => {
      const thrown = fail({ code: 'UsernameExistsException' });

      expect(thrown?.message).not.toContain('already exists');
    });

    // A trigger refusal already names the field to fix; the generic fallback
    // threw that away and left the visitor retyping the whole form.
    it('shows what a trigger refusal actually said', () => {
      const thrown = fail({
        name: 'UserLambdaValidationException',
        message:
          'PreSignUp failed with error Enter a phone number with its area code, ' +
          'including a leading + for numbers outside Canada and the US..',
      });

      expect(thrown?.message).toBe(
        'Enter a phone number with its area code, including a leading + for ' +
        'numbers outside Canada and the US.'
      );
    });

    it('leaves an unwrapped failure on its canned message', () => {
      const thrown = fail({ name: 'InvalidPasswordException', message: 'Password did not conform' });

      expect(thrown?.message).toBe('That password does not meet the requirements listed above.');
    });
  });

  // Every reset failure blamed the code, so people with a weak password kept
  // requesting new codes (#1111).
  describe('password reset failures say what went wrong', () => {
    const fail = async (error: unknown): Promise<string> => {
      spyOn(console, 'error');
      return (component as any)
        .withGenericError(
          () => Promise.reject(error),
          (LoginComponent as any).RESET_GENERIC_ERROR,
          (LoginComponent as any).RESET_ERRORS
        )
        .then(() => '', (e: Error) => e.message);
    };

    const weakPassword = 'That password does not meet the requirements listed above.';
    const badCode = 'That code is not valid or has expired. Check the code or request a new one.';
    const tooMany = 'Too many attempts. Wait a moment and try again.';

    [
      ['InvalidPasswordException', weakPassword],
      ['CodeMismatchException', badCode],
      ['ExpiredCodeException', badCode],
      ['LimitExceededException', tooMany],
      ['TooManyRequestsException', tooMany],
      ['TooManyFailedAttemptsException', tooMany],
    ].forEach(([name, message]) => {
      it(`${name} shows "${message}"`, async () => {
        expect(await fail({ name, message: 'raw Cognito text' })).toBe(message);
      });
    });

    it('keeps a generic message for anything else', async () => {
      expect(await fail({ name: 'InternalErrorException', message: 'raw Cognito text' }))
        .toBe('We could not reset your password. Please try again.');
    });

    // The weak-password message points at this list, so the two go together.
    it('lists the password requirements on the reset form', async () => {
      const el: HTMLElement = fixture.nativeElement;
      const settle = async () => {
        for (let i = 0; i < 5; i++) {
          await new Promise(resolve => setTimeout(resolve));
          fixture.detectChanges();
        }
      };
      component.services.handleForgotPassword = () => Promise.resolve({
        isPasswordReset: false,
        nextStep: { resetPasswordStep: 'CONFIRM_RESET_PASSWORD_WITH_CODE', codeDeliveryDetails: {} },
      });
      component.initialState = 'forgotPassword';
      component.showAmplifyAuth = true;
      await settle();

      const email = el.querySelector<HTMLInputElement>('amplify-forgot-password input')!;
      email.value = 'someone@example.com';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      el.querySelector<HTMLButtonElement>('amplify-forgot-password button[type="submit"]')!.click();
      await settle();

      const form = el.querySelector('amplify-confirm-reset-password')!;
      expect(form.querySelectorAll('h3').length).toBe(1);
      expect(form.querySelector('.password-requirements')?.textContent)
        .toContain('At least one special character');
    });

    it('uses these messages when the reset form is submitted', async () => {
      const spy = spyOn(component as any, 'withGenericError').and.resolveTo(undefined);

      await component.services.handleForgotPasswordSubmit({} as any);

      expect(spy.calls.mostRecent().args.slice(1)).toEqual([
        (LoginComponent as any).RESET_GENERIC_ERROR,
        (LoginComponent as any).RESET_ERRORS,
      ]);
    });
  });

  // #685: the field carried no "(Optional)" marker, so it read as mandatory
  // while an account could still be created without one. Account settings
  // already require a mobile number, so sign-up asks for one too.
  describe('mobile phone', () => {
    it('is required on submit', async () => {
      spyOn(console, 'error');
      const thrown = await (component.services.handleSignUp as any)({
        username: 'someone@example.com',
        password: 'Passw0rd!',
      }).then(() => null, (e: Error) => e);

      expect(component.mobilePhoneError).toBe('Mobile phone is required');
      expect(thrown.message).toContain('Mobile Phone Number');
    });

    it('is required on blur', () => {
      component.validateMobilePhone({ target: { value: '' } } as unknown as Event);

      expect(component.mobilePhoneError).toBe('Mobile phone is required');
    });

    it('accepts a valid number', () => {
      component.validateMobilePhone({ target: { value: '+1 (250) 555-1234' } } as unknown as Event);

      expect(component.mobilePhoneError).toBe('');
    });
  });

  // The summary drives the error alert; it used to be computed and discarded.
  describe('error summary', () => {
    it('names every field currently in error', () => {
      component.emailError = 'Email is required';
      component.cityError = 'City is required';
      (component as any).updateErrorSummary();

      expect(component.summaryError).toContain('Email');
      expect(component.summaryError).toContain('City');
      expect(component.summaryError).not.toContain('Province');
    });

    it('clears once the fields are valid', () => {
      component.emailError = 'Email is required';
      (component as any).updateErrorSummary();
      component.emailError = '';
      (component as any).updateErrorSummary();

      expect(component.summaryError).toBe('');
    });

    // The old guard re-threw the previous submit's summary before the errors
    // were cleared, so a corrected form could never be resubmitted.
    it('does not block a resubmit with the previous summary', async () => {
      spyOn(console, 'error');
      component.summaryError = 'Please fix the following before continuing: City.';

      const thrown = await (component.services.handleSignUp as any)({
        username: 'someone@example.com',
        password: '',
      }).then(() => null, (e: Error) => e);

      expect(thrown.message).toContain('Invalid fields');
      expect(thrown.message).not.toContain('City.');
    });
  });
});
