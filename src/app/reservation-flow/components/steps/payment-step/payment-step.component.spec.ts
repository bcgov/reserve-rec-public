import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef } from '@angular/core';
import { of, throwError } from 'rxjs';

import { PaymentStepComponent } from './payment-step.component';
import { StepperService } from '../../../services/stepper.service';
import { ApiService } from '../../../../services/api.service';
import { provideRouter } from '@angular/router';

describe('PaymentStepComponent', () => {
  let component: PaymentStepComponent;
  let apiService: jasmine.SpyObj<ApiService>;
  let checkoutInstance: { createToken: jasmine.Spy };

  const setValidCardDetails = (): void => {
    component.cardholderName = 'Test Cardholder';
    component.cardNumberComplete.set(true);
    component.cardExpiryComplete.set(true);
    component.cardCVVComplete.set(true);
  };

  beforeEach(() => {
    apiService = jasmine.createSpyObj<ApiService>('ApiService', ['post']);
    checkoutInstance = {
      createToken: jasmine.createSpy('createToken')
    };

    TestBed.configureTestingModule({});
    component = TestBed.runInInjectionContext(() => new PaymentStepComponent(
      {} as StepperService,
      apiService,
      {} as ChangeDetectorRef
    ));

    component.cartItem = { feeInformation: { total: 25.5 } } as any;
    component.bookingId = 'booking-1';
    component.sessionId = 'session-1';
    component.user = {
      sub: 'user-1',
      given_name: 'Test',
      family_name: 'User',
      email: 'test@example.com',
      'custom:streetAddress': '1 Test Street',
      'custom:city': 'Victoria',
      'custom:province': 'British Columbia',
      'custom:postalCode': 'V8W 1A1',
      'custom:country': 'Canada',
      'custom:mobilePhone': '+12505550123',
    };
    (component as any).checkoutInstance = checkoutInstance;
    setValidCardDetails();
  });

  it('does not tokenize or submit when card details are invalid', () => {
    component.cardCVVComplete.set(false);

    component.onSubmit();

    expect(checkoutInstance.createToken).not.toHaveBeenCalled();
    expect(apiService.post).not.toHaveBeenCalled();
    expect(component.paymentError()).toContain('complete all card fields');
  });

  it('submits the booking total and emits completion after payment succeeds', () => {
    apiService.post.and.returnValue(of({ data: { response: { success: true } } }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });

    const completed: boolean[] = [];
    const processing: boolean[] = [];
    component.stepCompleted.subscribe(value => completed.push(value));
    component.processingChange.subscribe(value => processing.push(value));

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      bookingId: 'booking-1',
      sessionId: 'session-1',
      trnAmount: 25.5,
      token: 'token-1',
      userId: 'user-1',
      cardholderName: 'Test Cardholder'
    }));
    expect(completed).toEqual([true]);
    expect(processing).toEqual([true, false]);
    expect(component.isProcessing()).toBeFalse();
    expect(component.paymentSucceeded()).toBeTrue();

    component.onSubmit();

    expect(checkoutInstance.createToken).toHaveBeenCalledTimes(1);
    expect(apiService.post).toHaveBeenCalledTimes(1);
  });

  it('sends booking completion details from the form in the payment request', () => {
    component.form = {
      value: {
        addressInfo: {
          streetAddress: '12 Main Street',
          city: 'Victoria',
          postalCode: 'V8W 1A1',
          province: 'British Columbia',
          country: 'Canada'
        },
        equipmentInfo: {
          licensePlate: 'ABC123',
          registeredProvince: 'BC'
        },
        equipmentDetails: 'Tent',
        smsOptIn: true
      }
    } as any;
    component.cartItem = {
      feeInformation: { total: 25.5 },
      vehicleInformation: [{ licensePlate: '', licensePlateRegistrationRegion: '' }],
      smsOptIn: false
    } as any;
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      namedOccupant: {
        contactInfo: {
          streetAddress: '12 Main Street',
          city: 'Victoria',
          postalCode: 'V8W 1A1',
          province: 'British Columbia',
          country: 'Canada'
        }
      },
      vehicleInformation: [{
        licensePlate: 'ABC123',
        licensePlateRegistrationRegion: 'BC'
      }],
      equipmentInformation: 'Tent',
      smsOptIn: true
    }));
  });

  it('allows another attempt when the transaction is declined', () => {
    apiService.post.and.returnValues(
      of({ success: false }) as any,
      of({ success: true }) as any
    );
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });

    component.onSubmit();
    component.onSubmit();

    expect(checkoutInstance.createToken).toHaveBeenCalledTimes(2);
    expect(apiService.post).toHaveBeenCalledTimes(2);
    expect(component.paymentSucceeded()).toBeTrue();
  });

  it('uses the Cognito profile for the account billing address', () => {
    component.user = {
      sub: 'user-1',
      given_name: 'Ada',
      family_name: 'Lovelace',
      email: 'ada@example.com',
      'custom:streetAddress': '12 Main Street',
      'custom:unitNumber': 'Unit 4',
      'custom:city': 'Victoria',
      'custom:province': 'British Columbia',
      'custom:postalCode': 'V8W 1A1',
      'custom:country': 'Canada',
      'custom:mobilePhone': '+12505550123',
    };
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      billingName: 'Ada Lovelace',
      email: 'ada@example.com',
      address1: '12 Main Street',
      address2: 'Unit 4',
      city: 'Victoria',
      province: 'BC',
      postalCode: 'V8W 1A1',
      country: 'CA',
      phoneNumber: '+12505550123',
    }));
  });

  it('converts ISO subdivision codes for Worldline and displays account names', () => {
    component.user['custom:country'] = 'CA';
    component.user['custom:province'] = 'CA-BC';
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => callback({ token: 'token-1' }));

    expect(component.accountInfo.addressLines.join(' ')).toContain('British Columbia');
    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      country: 'CA', province: 'BC',
    }));
  });

  it('converts a US subdivision code for Worldline', () => {
    component.user['custom:country'] = 'US';
    component.user['custom:province'] = 'US-WA';
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => callback({ token: 'token-1' }));

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      country: 'US', province: 'WA',
    }));
  });

  it('sends the Worldline placeholder for a non-Canadian, non-US subdivision', () => {
    component.user['custom:country'] = 'DE';
    component.user['custom:province'] = 'DE-BY';
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => callback({ token: 'token-1' }));

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      country: 'DE', province: '--',
    }));
    expect(component.user['custom:province']).toBe('DE-BY');
  });

  it('permits a country without subdivisions and requires one after switching to Canada', () => {
    component.user['custom:country'] = 'AI';
    component.user['custom:province'] = '';
    expect(component.isFormValid()).toBeTrue();
    component.user['custom:country'] = 'CA';
    expect(component.isFormValid()).toBeFalse();
  });

  it('submits an alternate billing country without a subdivision', () => {
    component.billingAddressOption = 'different';
    component.alternateBillingDetails = {
      firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com',
      address1: '12 Main Street', address2: '', city: 'The Valley',
      province: '', postalCode: 'AI-2640', country: 'AI', phoneNumber: '+12505550123',
    };
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => callback({ token: 'token-1' }));

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      country: 'AI', province: '--',
    }));
  });

  it('clears the alternate province and updates validation when the country changes', () => {
    const markStepValid = jasmine.createSpy('markStepValid');
    (component as any).stepperService = { markStepValid };
    component.billingAddressOption = 'different';
    component.onCountryChange('CA');
    expect(component.filterProv.some(province => province.code === 'CA-BC')).toBeTrue();
    component.alternateBillingDetails.province = 'CA-BC';

    component.onCountryChange('AI');
    expect(component.alternateBillingDetails.country).toBe('AI');
    expect(component.alternateBillingDetails.province).toBe('');
    expect(component.filterProv.length).toBe(0);
    expect(markStepValid).toHaveBeenCalled();
  });

  it('requires complete account billing details before tokenizing', () => {
    component.user = {
      sub: 'user-1',
      given_name: 'Ada',
      family_name: 'Lovelace',
      email: 'ada@example.com',
    };

    component.onSubmit();

    expect(checkoutInstance.createToken).not.toHaveBeenCalled();
    expect(apiService.post).not.toHaveBeenCalled();
    expect(component.paymentError()).toContain('billing information');
  });

  it('requires valid separate billing details before tokenizing', () => {
    component.billingAddressOption = 'different';
    component.alternateBillingDetails = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'not-an-email',
      address1: '12 Main Street',
      address2: '',
      city: 'Victoria',
      province: 'British Columbia',
      postalCode: 'V8W 1A1',
      country: 'Canada',
      phoneNumber: '+12505550123',
    };

    component.onSubmit();

    expect(checkoutInstance.createToken).not.toHaveBeenCalled();
    expect(apiService.post).not.toHaveBeenCalled();
    expect(component.paymentError()).toContain('billing information');
  });

  it('submits independently entered billing details when selected', () => {
    component.billingAddressOption = 'different';
    component.alternateBillingDetails = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      address1: '12 Main Street',
      address2: 'Unit 4',
      city: 'Victoria',
      province: 'British Columbia',
      postalCode: 'V8W 1A1',
      country: 'Canada',
      phoneNumber: '+12505550123',
    };
    apiService.post.and.returnValue(of({ success: true }) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });

    component.onSubmit();

    expect(apiService.post).toHaveBeenCalledWith('transactions', jasmine.objectContaining({
      billingName: 'Ada Lovelace',
      email: 'ada@example.com',
      address1: '12 Main Street',
      province: 'BC',
      country: 'CA',
      phoneNumber: '+12505550123',
      cardholderName: 'Test Cardholder',
    }));
  });

  it('clears processing state and reports tokenization errors', () => {
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ error: { message: 'Invalid card' } });
    });
    const processing: boolean[] = [];
    component.processingChange.subscribe(value => processing.push(value));

    component.onSubmit();

    expect(processing).toEqual([true, false]);
    expect(component.isProcessing()).toBeFalse();
    expect(component.paymentError()).toBe('Invalid card');
    expect(apiService.post).not.toHaveBeenCalled();
  });

  it('clears processing state when the transaction request fails', () => {
    apiService.post.and.returnValue(throwError(() => ({
      error: { message: 'Transaction rejected' }
    })) as any);
    checkoutInstance.createToken.and.callFake((callback: (result: any) => void) => {
      callback({ token: 'token-1' });
    });
    const processing: boolean[] = [];
    component.processingChange.subscribe(value => processing.push(value));

    component.onSubmit();

    expect(processing).toEqual([true, false]);
    expect(component.isProcessing()).toBeFalse();
    expect(component.paymentError()).toBe('Transaction rejected');
  });

  it('ignores repeated submits while tokenization is in progress', () => {
    component.onSubmit();
    component.onSubmit();

    expect(checkoutInstance.createToken).toHaveBeenCalledTimes(1);
    expect(component.isProcessing()).toBeTrue();
  });
});

describe('alternate billing address form', () => {
  it('updates province options through the rendered form and disables empty lists', async () => {
    await TestBed.configureTestingModule({
      imports: [PaymentStepComponent],
      providers: [
        provideRouter([]),
        { provide: StepperService, useValue: jasmine.createSpyObj('StepperService', ['markStepValid']) },
        { provide: ApiService, useValue: jasmine.createSpyObj('ApiService', ['post']) },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PaymentStepComponent);
    const component = fixture.componentInstance;
    component.billingAddressOption = 'different';
    fixture.detectChanges();
    await fixture.whenStable();
    component.billingCountryControl.setValue('CA');
    fixture.detectChanges();
    await fixture.whenStable();
    const select = fixture.nativeElement.querySelector('#billing-province-select') as HTMLSelectElement;
    expect(select.disabled).toBeFalse();
    select.value = 'CA-BC';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.alternateBillingDetails.province).toBe('CA-BC');

    component.billingCountryControl.setValue('AI');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(select.disabled).toBeTrue();
    expect(component.alternateBillingDetails.province).toBe('');
  });
});
