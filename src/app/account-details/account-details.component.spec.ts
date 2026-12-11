import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';

import { AccountDetailsComponent } from './account-details.component';
import { AuthService } from '../services/auth.service';
import { ToastService } from '../services/toast.service';
import { provideRouter } from '@angular/router';
import { FormControl } from '@angular/forms';

const MOCK_USER = {
  given_name: 'Test',
  family_name: 'User',
  email: 'test@test.com',
  'custom:streetAddress': '123 Main St',
  'custom:unitNumber': '4',
  'custom:city': 'Vancouver',
  'custom:province': 'CA-BC',
  'custom:postalCode': 'V9C 4G1',
  'custom:country': 'CA',
  'custom:mobilePhone': '6786786761',
  'custom:secondaryNumber': '6045550181',
  'custom:licensePlate': 'ABC123',
  'custom:vehicleRegLocale': 'Yukon',
};

describe('AccountDetailsComponent', () => {
  let component: AccountDetailsComponent;
  let fixture: ComponentFixture<AccountDetailsComponent>;
  let authService: jasmine.SpyObj<AuthService>;

  beforeEach(async () => {
    authService = jasmine.createSpyObj('AuthService',
      ['getCurrentUser', 'isBcscUser', 'checkEmailVerification', 'updateUserProfile', 'logout', 'handleResendAttributeCodeToEmail']);
    authService.getCurrentUser.and.returnValue(MOCK_USER);
    authService.isBcscUser.and.returnValue(false);
    authService.checkEmailVerification.and.resolveTo(true);
    authService.updateUserProfile.and.resolveTo();

    await TestBed.configureTestingModule({
      imports: [AccountDetailsComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['addMessage']) },
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AccountDetailsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  function text(): string {
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  function formCount(): number {
    return (fixture.nativeElement as HTMLElement).querySelectorAll('form').length;
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // QA send-back #63: read-only details and the edit form were both on the page
  // at once, with the Edit button still showing. The two blocks must be mutually
  // exclusive for every value of `editing`.
  // #743: the banner shown to BC Services Card users pointed at bceid.ca, a
  // different login service the public site does not even offer.
  describe('BC Services Card notice', () => {
    // The notice lives in the @else of the loading guard, so the fixture has to
    // settle before anything below the spinner exists to query.
    async function bcscFixture(): Promise<HTMLElement> {
      authService.isBcscUser.and.returnValue(true);
      const f = TestBed.createComponent(AccountDetailsComponent);
      f.detectChanges();
      await f.whenStable();
      f.detectChanges();
      return f.nativeElement as HTMLElement;
    }

    it('links to the BC Services Card page for changing personal information', async () => {
      const link = (await bcscFixture()).querySelector('.alert-info a') as HTMLAnchorElement;

      expect(link).not.toBeNull();
      expect(link.href).toBe(
        'https://www2.gov.bc.ca/gov/content/governments/government-id/bc-services-card/your-card/change-personal-information'
      );
    });

    it('does not send BC Services Card users to BCeID', async () => {
      const host = await bcscFixture();

      expect(host.querySelector('.alert-info')).not.toBeNull();
      expect(host.innerHTML).not.toContain('bceid.ca');
    });

    it('shows no such notice for a non-BCSC user', () => {
      expect((fixture.nativeElement as HTMLElement).querySelector('.alert-info')).toBeNull();
    });
  });

  // #944: a province with no plate was saved but the read-only card said
  // "No vehicle information added."
  describe('read-only vehicle information', () => {
    function vehicleText(plate: string, locale: string): string {
      authService.getCurrentUser.and.returnValue({
        ...MOCK_USER, 'custom:licensePlate': plate, 'custom:vehicleRegLocale': locale,
      });
      fixture.detectChanges();
      return text();
    }

    it('shows plate and province together', () => {
      expect(vehicleText('ABC123', 'Yukon')).toContain('ABC123, Yukon');
    });

    it('shows a saved vehicle ISO code as a province name', () => {
      expect(vehicleText('ABC123', 'CA-BC')).toContain('ABC123, British Columbia');
    });

    it('shows the province when no plate is set', () => {
      const t = vehicleText('', 'Yukon');
      expect(t).toContain('Yukon');
      expect(t).not.toContain(', Yukon');
      expect(t).not.toContain('No vehicle information added.');
    });

    it('shows the plate alone with no trailing comma', () => {
      const t = vehicleText('ABC123', '');
      expect(t).toContain('ABC123');
      expect(t).not.toContain('ABC123,');
    });

    it('shows the empty message when neither is set', () => {
      expect(vehicleText('', '')).toContain('No vehicle information added.');
    });
  });

  describe('edit sections are mutually exclusive', () => {
    it('shows read-only details and no form when not editing', () => {
      expect(component.editing).toBeNull();
      expect(text()).toContain('Phone numbers');
      expect(formCount()).toBe(0);
    });

    it('hides the read-only contact details while editing contact', () => {
      component.startEdit('contact');
      fixture.detectChanges();

      expect(text()).not.toContain('Phone numbers');
      expect(formCount()).toBe(1);
    });

    it('loads the saved country options and selects the saved province', async () => {
      component.startEdit('contact');
      fixture.detectChanges();
      await fixture.whenStable();

      const provinceSelect = (fixture.nativeElement as HTMLElement)
        .querySelector('#province-select') as HTMLSelectElement;

      expect(component.filterProv.some(prov => prov.code === 'CA-BC')).toBeTrue();
      expect(provinceSelect.value).toBe('CA-BC');
    });

    it('selects and saves legacy country and province names as codes', async () => {
      authService.getCurrentUser.and.returnValue({
        ...MOCK_USER, 'custom:country': 'Canada', 'custom:province': 'British Columbia',
      });
      component.startEdit('contact');
      fixture.detectChanges();
      await fixture.whenStable();

      const provinceSelect = (fixture.nativeElement as HTMLElement)
        .querySelector('#province-select') as HTMLSelectElement;
      expect(component.contactForm.controls.country.value).toBe('CA');
      expect(provinceSelect.value).toBe('CA-BC');

      await component.saveContact();
      expect(authService.updateUserProfile).toHaveBeenCalledWith(jasmine.objectContaining({
        'custom:country': 'CA', 'custom:province': 'CA-BC',
      }));
    });

    it('allows a BCSC user with a non-BC, non-Canadian address to save phone numbers', async () => {
      authService.isBcscUser.and.returnValue(true);
      authService.getCurrentUser.and.returnValue({
        given_name: 'Test',
        family_name: 'User',
        email: 'test@test.com',
        address: JSON.stringify({
          street_address: '123 Main St', locality: 'Seattle', region: 'WA',
          postal_code: '98101', country: 'US',
        }),
        'custom:mobilePhone': '2505550123',
        'custom:secondaryNumber': '',
      });
      component.startEdit('contact');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const save = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('form button'))
        .find(button => button.textContent?.trim() === 'Save') as HTMLButtonElement;
      expect(save.disabled).toBeFalse();
      save.click();
      await fixture.whenStable();

      expect(authService.updateUserProfile).toHaveBeenCalledWith({
        'custom:mobilePhone': '+12505550123',
        'custom:secondaryNumber': '',
      });
    });

    it('updates province options when changing away from the saved country', () => {
      component.startEdit('contact');
      fixture.detectChanges();

      component.contactForm.controls.country.setValue('US');

      expect(component.filterProv.some(prov => prov.code === 'US-WA')).toBeTrue();
      expect(component.contactForm.controls.province.value).toBe('');
    });

    it('allows and saves an empty province for a country without subdivisions', async () => {
      component.startEdit('contact');
      fixture.detectChanges();

      component.contactForm.controls.country.setValue('AI');
      fixture.detectChanges();

      expect(component.contactForm.controls.province.value).toBe('');
      expect(component.contactForm.controls.province.valid).toBeTrue();
      const provinceSelect = (fixture.nativeElement as HTMLElement)
        .querySelector('#province-select') as HTMLSelectElement;
      expect(provinceSelect.value).toBe('');

      await component.saveContact();

      expect(authService.updateUserProfile).toHaveBeenCalledWith(
        jasmine.objectContaining({
          'custom:country': 'AI',
          'custom:province': '',
        })
      );
    });

    it('clears a province/state that is not valid for the newly selected supported country', () => {
      component.startEdit('contact');
      fixture.detectChanges();

      component.contactForm.controls.country.setValue('US');

      expect(component.contactForm.controls.province.value).toBe('');
      expect(component.contactForm.controls.province.invalid).toBeTrue();
    });

    it('requires a province again after switching back or clearing the country', () => {
      component.startEdit('contact');
      fixture.detectChanges();

      component.contactForm.controls.country.setValue('AI');
      expect(component.contactForm.controls.province.valid).toBeTrue();
      component.contactForm.controls.country.setValue('CA');
      expect(component.contactForm.controls.province.invalid).toBeTrue();
      component.contactForm.controls.country.setValue(null);
      expect(component.filterProv.length).toBe(0);
      expect(component.contactForm.controls.province.invalid).toBeTrue();
    });

    it('hides the read-only vehicle details while editing vehicle', () => {
      component.startEdit('vehicle');
      fixture.detectChanges();

      expect(text()).not.toContain('ABC123, Yukon');
      expect(formCount()).toBe(1);
    });

    it('saves a selected vehicle code without changing contact details', async () => {
      component.startEdit('vehicle');
      fixture.detectChanges();
      component.vehicleForm.controls.vehicleRegLocale.setValue('US-WA');

      await component.saveVehicle();

      expect(authService.updateUserProfile).toHaveBeenCalledWith(jasmine.objectContaining({
        'custom:vehicleRegLocale': 'US-WA',
      }));
      expect(component.contactForm.controls.province.value).toBe('');
    });

    it('does not save an unselected vehicle search', async () => {
      component.startEdit('vehicle');
      component.vehicleForm.controls.vehicleRegLocale.setErrors({ selection: true });

      await component.saveVehicle();

      expect(authService.updateUserProfile).not.toHaveBeenCalled();
    });

    it('selects a vehicle region using the search without a dropdown chevron', async () => {
      component.startEdit('vehicle');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const host = fixture.nativeElement.querySelector('app-province-search') as HTMLElement;
      const input = host.querySelector('input') as HTMLInputElement;
      expect(getComputedStyle(input).backgroundImage).toBe('none');
      expect(host.querySelector('button[aria-label="Clear province or state"]')).not.toBeNull();
      input.focus();
      input.value = 'British Columbia (Can';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await fixture.whenStable();
      fixture.detectChanges();
      const option = host.querySelector('typeahead-container button.dropdown-item') as HTMLButtonElement;
      expect(option.textContent).toContain('British Columbia');
      option.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(component.vehicleForm.controls.vehicleRegLocale.value).toBe('CA-BC');
    });

    it('restores the read-only view and removes the form after a successful save', async () => {
      component.startEdit('contact');
      fixture.detectChanges();
      expect(formCount()).toBe(1);

      await component.saveContact();
      fixture.detectChanges();

      expect(component.editing).toBeNull();
      expect(formCount()).toBe(0);
      expect(text()).toContain('Phone numbers');
    });

    it('keeps the form open when the save fails', async () => {
      authService.updateUserProfile.and.rejectWith(new Error('nope'));
      component.startEdit('contact');
      fixture.detectChanges();

      await component.saveContact();
      fixture.detectChanges();

      expect(component.editing).toBe('contact');
      expect(formCount()).toBe(1);
    });
  });

  // #634 item 6: while one section is being edited, the other sections should
  // still look enabled — only their buttons are disabled.
  it('does not dim the other cards while editing', () => {
    component.startEdit('contact');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.card.opacity-50').length).toBe(0);

    const editButtons = [...el.querySelectorAll('button')]
      .filter(b => (b.textContent ?? '').trim() === 'Edit') as HTMLButtonElement[];
    expect(editButtons.length).toBeGreaterThan(0);
    expect(editButtons.every(b => b.disabled)).toBeTrue();
  });

  it('only allows one card to be edited at a time', () => {
    component.startEdit('contact');
    component.startEdit('vehicle');

    expect(component.editing).toBe('contact');
  });

  // Cancel is the same editing -> null transition as a successful save, and it
  // needs the same explicit teardown. Both cards share cancelEdit().
  ([['contact', 0], ['vehicle', 1]] as const).forEach(([section, editIndex]) => {
    it(`removes the ${section} form after clicking Cancel, without a manual detectChanges`, async () => {
      fixture.autoDetectChanges(true);
      const el = fixture.nativeElement as HTMLElement;

      const edit = [...el.querySelectorAll('button')]
        .filter(b => (b.textContent ?? '').trim() === 'Edit')[editIndex] as HTMLButtonElement;
      edit.click();
      await fixture.whenStable();
      expect(component.editing).toBe(section);
      expect(el.querySelectorAll('form').length).toBe(1);

      const cancel = Array.from(el.querySelectorAll('form button'))
        .find(b => (b.textContent ?? '').trim() === 'Cancel') as HTMLButtonElement;
      cancel.click();
      await fixture.whenStable();

      expect(component.editing).toBeNull();
      expect(el.querySelectorAll('form').length).toBe(0);
      expect(el.textContent).toContain('Phone numbers');
    });
  });

  // Drives the component the way a browser does — a real click on Save, with
  // zone-driven change detection rather than a manual detectChanges().
  it('removes the form after clicking Save, without a manual detectChanges', async () => {
    fixture.autoDetectChanges(true);

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('.card-header button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelectorAll('form').length).toBe(1);

    const save = Array.from(el.querySelectorAll('form button'))
      .find(b => (b.textContent ?? '').trim() === 'Save') as HTMLButtonElement;
    save.click();
    await fixture.whenStable();

    expect(component.editing).toBeNull();
    expect(el.querySelectorAll('form').length).toBe(0);
    expect(el.textContent).toContain('Phone numbers');
  });

  // #634 item 3: Cancel is a button in the design, not a text link.
  ['contact', 'vehicle'].forEach(section => {
    it(`renders Cancel as a button rather than a link in the ${section} form`, () => {
      component.startEdit(section as any);
      fixture.detectChanges();

      const cancel = Array.from(fixture.nativeElement.querySelectorAll('form button'))
        .find((b: any) => (b.textContent ?? '').trim() === 'Cancel') as HTMLButtonElement;

      expect(cancel).toBeTruthy();
      expect(cancel.classList).not.toContain('btn-link');
      expect(cancel.classList).toContain('btn-outline-primary');
    });
  });

  // #634 item 4: on narrow screens the cards read Contact, Vehicle, Account
  // management. lg+ keeps the original 8 + 4 row followed by Vehicle.
  it('stacks the cards in the designed order on mobile without changing the lg layout', () => {
    const columns = Array.from(
      fixture.nativeElement.querySelectorAll('.row > div[class*="col-lg"]')
    ) as HTMLElement[];

    const labelled = columns.map(col => ({
      // The Vehicle header carries a nested "(optional)" span; drop it so the
      // assertion reads as the card names themselves.
      title: col.querySelector('.card-header span')!.textContent!.replace(/\s*\(optional\)\s*$/, '').trim(),
      classes: col.className,
    }));

    const mobile = (c: string) => Number(/(?:^|\s)order-(\d)(?:\s|$)/.exec(c)![1]);
    const desktop = (c: string) => {
      const lg = /order-lg-(\d)/.exec(c);
      return lg ? Number(lg[1]) : mobile(c);
    };

    expect([...labelled].sort((a, b) => mobile(a.classes) - mobile(b.classes)).map(c => c.title))
      .toEqual(['Contact information', 'Vehicle information', 'Account management']);

    expect([...labelled].sort((a, b) => desktop(a.classes) - desktop(b.classes)).map(c => c.title))
      .toEqual(['Contact information', 'Account management', 'Vehicle information']);
  });

  // #634 item 2: the Figma status chips use an outline circle-check and a bare
  // xmark with no circle around it. Solid weights and a circled x were the
  // mismatch QA flagged, so pin the exact classes.
  describe('email verification status icon', () => {
    function statusIcon(selector: string): HTMLElement {
      return fixture.nativeElement.querySelector(`${selector} i`);
    }

    it('marks a verified email with an outline circle-check', () => {
      component.emailVerified = true;
      fixture.detectChanges();

      const icon = statusIcon('.status-verified');
      expect(icon.classList).toContain('fa-regular');
      expect(icon.classList).toContain('fa-circle-check');
      expect(icon.classList).not.toContain('fa-solid');
    });

    it('marks an unverified email with a bare xmark rather than a circled one', () => {
      component.emailVerified = false;
      fixture.detectChanges();

      const icon = statusIcon('.status-unverified');
      expect(icon.classList).toContain('fa-regular');
      expect(icon.classList).toContain('fa-xmark');
      expect(icon.classList).not.toContain('fa-circle-xmark');
    });
  });

  // Allow latin letters, reject unicode and unlikely punctuation
  describe('validation and formatting', () => {
    it('validates names using the custom name rule', () => {
      const validNames = [
        'Joe',
        'Joe Camper',
        "Jo'Connor",
        'Jose-Campere',
        '',
        'J. C.',
        'Camper-Joe',
        'Quiñones'
      ];

      validNames.forEach((name) => {
        expect(component.nameValidator(new FormControl(name))).toBeNull();
      });

      const invalidNames = [
        'Joe123',
        'J0e',
        'Joe@Doe',
        'Joe_Doe',
        'Joe!',
        '123',
        '毛泽东',
        'Иосифовна'
      ];

      invalidNames.forEach((name) => {
        expect(component.nameValidator(new FormControl(name))).toEqual({ pattern: true });
      });

      expect(component.nameValidator(new FormControl(''))).toBeNull();
    });

    it('requires a phone number when the mobile phone control is empty', () => {

      // Empty mobile phone is invalid
      const empty = component.phoneValidator(new FormControl(''));
      expect(empty).toEqual({ required: true });

      // Valid
      const valid = component.phoneValidator(new FormControl('2505551234'));
      expect(valid).toBeNull();

      // Short one digit
      const short = component.phoneValidator(new FormControl('250555123'));
      expect(short).toEqual({ pattern: true });
    });

    it('validates optional phone numbers without requiring them', () => {

      // Valid
      expect(component.phoneOptionalValidator(new FormControl(''))).toBeNull();
      expect(component.phoneOptionalValidator(new FormControl('2505551234'))).toBeNull();

      // Short one digit
      const short = component.phoneOptionalValidator(new FormControl('250555123'));
      expect(short).toEqual({ pattern: true });
    });

    // Formatting works
    it('formats phone numbers in the display format used by the component', () => {
      expect(component.formatPhone('')).toBe('');
      expect(component.formatPhone('2505551234')).toBe('(250) 555-1234');
      expect(component.formatPhone('12505551234')).toBe('+1 (250) 555-1234');
      expect(component.formatPhone('+12505550123')).toBe('+1 (250) 555-0123');
      expect(component.formatPhone('+447911123456')).toBe('+44 7911 123456');
      expect(component.formatPhone('821012345678')).toBe('+82 10 1234 5678');
    });

    it('keeps a typed + and every digit of a number it cannot place yet', () => {
      // A 10-digit international number would otherwise read as Canadian (#887).
      expect(component.formatPhone('+3545551')).toBe('+3545551');
      expect(component.formatPhone('+999123456789012')).toBe('+999123456789012');
    });

    it('accepts international numbers up to 15 digits and refuses what the API refuses', () => {
      expect(component.phoneValidator(new FormControl('+44 7911 123456'))).toBeNull();
      expect(component.phoneValidator(new FormControl('+4915123456789'))).toBeNull();
      expect(component.phoneValidator(new FormControl('821012345678'))).toBeNull();
      expect(component.phoneValidator(new FormControl('44791112345'))).toEqual({ pattern: true });
      expect(component.phoneOptionalValidator(new FormControl('586588'))).toEqual({ pattern: true });
    });

    it('saves numbers as E.164 without dropping the country code', async () => {
      component.startEdit('contact');
      component.contactForm.patchValue({ mobilePhone: '+44 7911 123456', secondaryNumber: '(250) 555-0123' });

      await component.saveContact();

      expect(authService.updateUserProfile).toHaveBeenCalledWith(jasmine.objectContaining({
        'custom:mobilePhone': '+447911123456',
        'custom:secondaryNumber': '+12505550123',
      }));
    });

    it('saves an empty alternate number as empty', async () => {
      component.startEdit('contact');
      component.contactForm.patchValue({ secondaryNumber: '' });

      await component.saveContact();

      expect(authService.updateUserProfile).toHaveBeenCalledWith(jasmine.objectContaining({
        'custom:secondaryNumber': '',
      }));
    });

    for (const [stored, shown, saved] of [
      ['+12505550123', '+1 (250) 555-0123', '+12505550123'],
      ['+447911123456', '+44 7911 123456', '+447911123456'],
      ['2505550123', '(250) 555-0123', '+12505550123'],
    ]) {
      it(`round-trips a stored ${stored} through load, display and save`, async () => {
        authService.getCurrentUser.and.returnValue({ ...MOCK_USER, 'custom:mobilePhone': stored });
        expect(component.formatPhone(stored)).toBe(shown);

        component.startEdit('contact');
        await component.saveContact();
        expect(authService.updateUserProfile.calls.mostRecent().args[0]['custom:mobilePhone']).toBe(saved);

        component.startEdit('contact');
        component.contactForm.patchValue({ mobilePhone: shown });
        await component.saveContact();
        expect(authService.updateUserProfile.calls.mostRecent().args[0]['custom:mobilePhone']).toBe(saved);
      });
    }

    it('auto-formats typed phone values after the debounce window', fakeAsync(() => {
      const mobile = component.contactForm.get('mobilePhone')!;
      const alt = component.contactForm.get('secondaryNumber')!;

      mobile.setValue('2505551234');
      tick(500);
      expect(mobile.value).toBe('(250) 555-1234');

      alt.setValue('12505551234');
      tick(500);
      expect(alt.value).toBe('+1 (250) 555-1234');
    }));
  });
});
