import { ChangeDetectorRef, Component, DestroyRef, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { NgdsFormsModule } from '@digitalspace/ngds-forms';
import { AuthService } from '../services/auth.service';
import { AuthValidationService } from '../services/auth-validation.service';
import { ToastService, ToastTypes } from '../services/toast.service';
import { BreadcrumbComponent } from '../shared/breadcrumb/breadcrumb.component';
import { AccountVerificationComponent } from '../shared/components/account-verification/account-verification.component';
import { debounceTime } from 'rxjs/operators';
import { Utils } from '../utils/utils';
import { normalizePhone } from '../utils/phone-utils';
import { ActivatedRoute, Router } from '@angular/router';
import { allCountriesPicklist, allProvinces, getCountryCodeFromName, getCountryNameFromCode, getProvinceCodeFromName, getProvinceNameFromCode } from '../utils/address-utils';
import { ProvinceSearchComponent } from '../shared/components/province-search/province-search.component';

type EditSection = 'contact' | 'vehicle' | null;

@Component({
  selector: 'app-account-details',
  standalone: true,
  imports: [BreadcrumbComponent, ReactiveFormsModule, NgdsFormsModule, AccountVerificationComponent, ProvinceSearchComponent],
  templateUrl: './account-details.component.html',
  styleUrl: './account-details.component.scss'
})
export class AccountDetailsComponent implements OnInit, OnDestroy {
  private destroyRef = inject(DestroyRef);

  public utils = Utils;
  public editing: EditSection = null;
  public loading = true;
  public saving = false;
  public emailVerified = false;

  public contactForm = new FormGroup({
    given_name: new FormControl('', [Validators.required, this.nameValidator.bind(this)]),
    family_name: new FormControl('', [Validators.required, this.nameValidator.bind(this)]),
    streetAddress: new FormControl('', Validators.required),
    unitNumber: new FormControl(''),
    city: new FormControl('', Validators.required),
    province: new FormControl('', Validators.required),
    postalCode: new FormControl('', Validators.required),
    country: new FormControl('', Validators.required),
    mobilePhone: new FormControl('', [Validators.required, this.phoneValidator.bind(this)]),
    secondaryNumber: new FormControl('', [this.phoneOptionalValidator.bind(this)]),
  });

  public vehicleForm = new FormGroup({
    licensePlate: new FormControl(''),
    vehicleRegLocale: new FormControl(''),
  });

  constructor(
    private authService: AuthService,
    private toastService: ToastService,
    private cd: ChangeDetectorRef,
    private route: ActivatedRoute,
    private router: Router,
    private validationService: AuthValidationService,
  ) {
    this.contactForm.controls.country.setValidators([
      Validators.required,
      control => this.validationService.validateCountry(control.value ?? '') ? { country: true } : null,
    ]);
    this.contactForm.controls.province.setValidators(control =>
      this.validationService.validateProvince(control.value ?? '', this.contactForm.controls.country.value ?? '')
        ? { required: true } : null
    );
    this.setupNameFormatter(this.contactForm.controls.given_name);
    this.setupNameFormatter(this.contactForm.controls.family_name);
    this.setupPhoneFormatter(this.contactForm.controls.mobilePhone);
    this.setupPhoneFormatter(this.contactForm.controls.secondaryNumber);

  }

  public allCountriesPicklist = allCountriesPicklist

  public getCountryName = getCountryNameFromCode;
  public getProvinceName = getProvinceNameFromCode;

  filterProv: typeof allProvinces = [];
  private selectedCountryCode: string | undefined;
  
  private updateProvinceOptions(country: string | null): void {
    const code = getCountryCodeFromName(country);
    this.filterProv = code
      ? allProvinces.filter(prov => prov.parent === code)
      : [];
    this.selectedCountryCode = code;
    this.contactForm.controls.province.updateValueAndValidity();
    this.cd.detectChanges();
  }

  onCountryChange(countryCode: string | null): void {
    if (getCountryCodeFromName(countryCode) !== this.selectedCountryCode) {
      this.contactForm.controls.province.setValue('');
    }
    this.updateProvinceOptions(countryCode);
  }

  async ngOnInit(): Promise<void> {
    try {
      this.emailVerified = await this.authService.checkEmailVerification();
    } catch (error) {
      console.error('Error getting email verification status: ', error);
      this.toastService.addMessage('Error getting email verification status.', 'Error', ToastTypes.ERROR);
    } finally {
      this.loading = false;
      this.cd.detectChanges();

      // Look for a URL fragment like #editContact to open an editing section
      const fragment = this.route.snapshot.fragment;
      if (fragment === 'editContact' || fragment === 'editVehicle') {
        this.startEdit(fragment === 'editContact' ? 'contact' : 'vehicle', false);
      }
    }
  }

  get user() {
    return this.authService.getCurrentUser();
  }

  // BCSC users' name/address come from their BC Services Card and are read-only here.
  get isBcsc(): boolean {
    return this.authService.isBcscUser();
  }

  logout() {
    this.authService.logout();
  }

  startEdit(section: Exclude<EditSection, null>, updateUrl = true): void {
    if (this.editing) return; // one card at a time (the others are disabled)
    const u = this.user || {};

    let address = {};
    if (typeof u?.address ==='string') {
      try {
        address = JSON.parse(u.address);
      } catch (e) {
        console.warn('Failed to parse user address JSON:', e);
      }
    } else if (typeof u?.address === 'object' && u.address !== null) {
      address = u.address;
    }

    const bcscCountry = address?.['country'] === 'CA' ? 'CA' : '';
    const bcscProvince = address?.['region'] === 'BC' ? 'CA-BC' : '';

    if (section === 'contact') {
      this.contactForm.reset({
        given_name: u.given_name || '',
        family_name: u.family_name || '',
        streetAddress: u['custom:streetAddress'] || address['street_address'] ||'',
        unitNumber: u['custom:unitNumber'] || '',
        city: u['custom:city'] || address['locality'] || '',
        province: this.isBcsc ? bcscProvince : getProvinceCodeFromName(u['custom:province']) || u['custom:province'] || '',
        postalCode: u['custom:postalCode'] || address['postal_code'] || '',
        country: this.isBcsc ? bcscCountry : getCountryCodeFromName(u['custom:country']) || u['custom:country'] || '',
        mobilePhone: u['custom:mobilePhone'] || '',
        secondaryNumber: u['custom:secondaryNumber'] || '',
      });
      this.updateProvinceOptions(this.contactForm.controls.country.value || u["custom:country"]);

      if (this.isBcsc) {
        this.contactForm.controls.province.disable();
        this.contactForm.controls.country.disable();
      } else {
        this.contactForm.controls.province.enable();
        this.contactForm.controls.country.enable();
      }

    } else {
      this.vehicleForm.reset({
        licensePlate: u['custom:licensePlate'] || '',
        vehicleRegLocale: getProvinceCodeFromName(u['custom:vehicleRegLocale']) || u['custom:vehicleRegLocale'] || '',
      });
      this.updateProvinceOptions(this.contactForm.controls.country.value || u["custom:country"]);
    }
    this.editing = section;

    if (updateUrl) {
      this.router.navigate([], {
        relativeTo: this.route,
        fragment: section === 'contact' ? 'editContact' : 'editVehicle',
        replaceUrl: true,
      });
    }
  }

  cancelEdit(): void {
    this.editing = null;
    this.clearEditFragment();
    // Same teardown problem as save(): clearing `editing` on its own leaves the
    // edit form's view in the DOM alongside the restored read-only details.
    this.cd.detectChanges();
  }

  async saveContact(): Promise<void> {
    const v = this.contactForm.getRawValue();
    
    // Check for empty mandatory fields
    const missingFields: string[] = [];
    
    if (!v.given_name?.trim()) missingFields.push('Given names');
    if (!v.family_name?.trim()) missingFields.push('Surname');

    // Address fields for non-BCSC users
    if (!this.isBcsc) {
      if (!v.streetAddress?.trim()) missingFields.push('Street address');
      if (!v.city?.trim()) missingFields.push('City');
      if (this.validationService.validateProvince(v.province ?? '', v.country ?? '')) missingFields.push('Province or state');
      if (!v.postalCode?.trim()) missingFields.push('Postal or zip code');
      if (!v.country?.trim()) missingFields.push('Country');
    }

    if (!v.mobilePhone?.trim()) missingFields.push('Mobile phone');
    
    v.mobilePhone = normalizePhone(v.mobilePhone) ?? '';
    v.secondaryNumber = normalizePhone(v.secondaryNumber) ?? '';

    if (missingFields.length > 0) {
      const fieldList = missingFields.join(', ');
      this.toastService.addMessage(`Please fill in the following required fields: ${fieldList}`, 'Validation Error', ToastTypes.ERROR);
      // Mark fields as touched to show error states
      Object.keys(this.contactForm.controls).forEach(key => {
        if (key !== 'unitNumber' && key !== 'secondaryNumber') {
          this.contactForm.get(key)?.markAsTouched();
        }
      });
      return;
    }

    // Validate country but only for non-BCSC users, since BCSC can't change it
    if (!this.isBcsc && this.validationService.validateCountry(v.country ?? '')) {
      this.toastService.addMessage('Please select a valid country.', 'Validation Error', ToastTypes.ERROR);
      this.contactForm.controls.country.markAsTouched();
      return;
    }

    if (this.isBcsc) {
      // Only save phone numbers for BCSC users (that's all they can change)
      await this.save({
        'custom:mobilePhone': v.mobilePhone ?? '',
        'custom:secondaryNumber': v.secondaryNumber ?? '',
      });
    } else {
      await this.save({
        given_name: v.given_name ?? '',
        family_name: v.family_name ?? '',
        'custom:streetAddress': v.streetAddress ?? '',
        'custom:unitNumber': v.unitNumber ?? '',
        'custom:city': v.city ?? '',
        'custom:province': v.province ?? '',
        'custom:postalCode': v.postalCode ?? '',
        'custom:country': v.country ?? '',
        'custom:mobilePhone': v.mobilePhone ?? '',
        'custom:secondaryNumber': v.secondaryNumber ?? '',
      });
    }
  }

  async saveVehicle(): Promise<void> {
    if (this.vehicleForm.invalid) {
      this.vehicleForm.markAllAsTouched();
      return;
    }
    const v = this.vehicleForm.getRawValue();
    await this.save({
      'custom:licensePlate': v.licensePlate ?? '',
      'custom:vehicleRegLocale': v.vehicleRegLocale ?? '',
    });
  }

  private async save(attributes: Record<string, string>): Promise<void> {
    this.saving = true;
    try {
      await this.authService.updateUserProfile(attributes);
      this.toastService.addMessage('Your account information has been updated.', 'Saved', ToastTypes.SUCCESS);
      this.editing = null;
      this.clearEditFragment();
    } catch {
      this.toastService.addMessage('We could not save your changes. Please try again.', 'Error', ToastTypes.ERROR);
    } finally {
      this.saving = false;
      // `editing` and `saving` are plain properties mutated in a post-await
      // continuation. Without this the edit form's view is not torn down, so the
      // form stays on screen alongside the restored read-only details
      // (QA send-back on #63). Verified: forcing detection here is what the
      // manual ng.applyChanges() reproduction needed to clear it.
      this.cd.detectChanges();
    }
  }

  // Clear the editing fragment from the URL when user has saved their changes or cancelled
  private clearEditFragment(): void {
    if (this.route.snapshot.fragment) {
      this.router.navigate([], {
        relativeTo: this.route,
        fragment: undefined,
        replaceUrl: true,
      });
    }
  }

  onEmailVerified(): void {
    this.emailVerified = true;
    this.cd.detectChanges();
  }

  nameValidator(control: AbstractControl): ValidationErrors | null {
    const val = (control.value ?? '').toString().trim();

    // Let empty values pass so Validators.required can handle empty state independently
    if (!val) {
      return null;
    }

    const nameRegex = /^\p{sc=Latin}[\p{sc=Latin}\s'\-.]*$/u;

    if (!nameRegex.test(val)) {
      return { pattern: true }; // Match the error key configured in your template
    }

    return null;
  }

  setupNameFormatter(control: FormControl<string | null>): void {
    control.valueChanges.pipe(
      takeUntilDestroyed(this.destroyRef),
      debounceTime(500)
    ).subscribe((value) => {
      if (!value) return;


      // TODO: temporary fix to prevent stacking
      this.cd.detectChanges();
    });
  }

  // required actual data first (phone number entered), then we check the pattern
  phoneValidator(control: AbstractControl): ValidationErrors | null {
    const val = (control.value ?? '').toString();

    if (!val.replace(/\D/g, '')) return { required: true };
    return this.phoneOptionalValidator(control);
  }

  phoneOptionalValidator(control: AbstractControl): ValidationErrors | null {
    const val = (control.value ?? '').toString();

    if (!val.replace(/\D/g, '')) return null;
    return normalizePhone(val) ? null : { pattern: true };
  }

  // Pass the value into the formatter after a short debounce
  // which allow them to go back and edit digits before formatter kicks in
  setupPhoneFormatter(control: FormControl<string | null>): void {
    control.valueChanges.pipe(
      takeUntilDestroyed(this.destroyRef),
      debounceTime(500)
    ).subscribe((value) => {
      if (!value) return;

      const formatted = this.utils.formatPhone(value);
      
      // Only update if the value actually changed to avoid infinite loop
      if (formatted !== value) {
        control.setValue(formatted, { emitEvent: false });
      }

      // TODO: temporary fix to prevent stacking
      this.cd.detectChanges();
    });
  }

  formatPhone(value: string): string {
    return this.utils.formatPhone(value);
  }

  /**
   * Extract BCSC address from UserAttributes array
   * BCSC returns address as a JSON string in the UserAttributes array
   */
  getBcscAddress(): any {
    try {
      const user = this.user;

      if (!user) {
        return null;
      }

      // BCSC user object has address as a direct property (JSON string), not in UserAttributes array
      if (!user.address) {
        console.log('getBcscAddress - no address property on user object');
        return null;
      }

      let address = {};
      if (typeof user.address ==='string') {
        try {
          address = JSON.parse(user.address);
        } catch (e) {
          console.warn('Failed to parse user address JSON:', e);
        }
      } else if (typeof user.address === 'object' && user.address !== null) {
        address = user.address;
      }

      // Don't shorten CANADA to CA when it comes from BCSC
      if (address?.['country'] === 'CA') {
        address['country'] = 'CANADA'
      } else {
        address['country'] = 'Other';
      }
      
      if (address?.['province'] === 'BC') {
        address['province'] = 'BRITISH COLUMBIA'
      } else {
        address['province'] = 'Other';
      }
      
      return address;
    } catch (error) {
      console.error('Error parsing BCSC address:', error);
      return null;
    }
  }

  ngOnDestroy(): void {
    // TODO: this is a temporary fix
    this.cd.detectChanges()
  }
}
