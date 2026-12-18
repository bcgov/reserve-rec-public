import { TestBed } from '@angular/core/testing';
import { FormGroup } from '@angular/forms';
import { EquipmentStepComponent } from './equipment-step.component';
import { StepperService } from '../../../services/stepper.service';
import { CartItem } from '../../../../services/cart.service';

describe('EquipmentStepComponent', () => {
  const setup = (activitySubType: string, user: Record<string, string> = {}) => {
    const stepper = jasmine.createSpyObj<StepperService>('StepperService', ['markStepValid']);
    const component = new EquipmentStepComponent(stepper);
    component.form = new FormGroup({});
    component.cartItem = { activitySubType } as CartItem;
    component.user = user;
    component.ngOnInit();
    return { component, stepper };
  };

  it('blocks a parking pass until plate and province are both filled', () => {
    const { component, stepper } = setup('vehicleParking');
    const equipment = component.form!.get('equipmentInfo')!;

    expect(component.isStepValid()).toBeFalse();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, false);
    equipment.setValue({ licensePlate: 'ABC123', registeredProvince: '' });
    expect(component.isStepValid()).toBeFalse();
    equipment.setValue({ licensePlate: 'ABC123', registeredProvince: 'CA-BC' });
    expect(component.isStepValid()).toBeTrue();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, true);
  });

  it('accepts a parking pass with saved vehicle information', () => {
    const { component } = setup('vehicleParking', {
      'custom:licensePlate': 'ABC123',
      'custom:vehicleRegLocale': 'British Columbia',
    });

    expect(component.isStepValid()).toBeTrue();
    expect(component.form!.get('equipmentInfo.registeredProvince')!.value).toBe('CA-BC');
  });

  it('keeps vehicle information optional for other passes', () => {
    const { component, stepper } = setup('dayUse');

    expect(component.isStepValid()).toBeTrue();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, true);
  });
});

describe('equipment registration search', () => {
  it('limits suggestions and selects a specific country for a duplicated name', async () => {
    await TestBed.configureTestingModule({
      imports: [EquipmentStepComponent],
      providers: [{ provide: StepperService, useValue: jasmine.createSpyObj('StepperService', ['markStepValid']) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(EquipmentStepComponent);
    fixture.componentInstance.form = new FormGroup({});
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const input = host.querySelector('app-province-search input') as HTMLInputElement;
    input.focus();
    input.value = 'C';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('typeahead-container')).toBeNull();

    input.value = 'Ce';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelectorAll('typeahead-container button.dropdown-item').length).toBe(5);
    expect(fixture.componentInstance.form.get('equipmentInfo.registeredProvince')?.hasError('selection')).toBeTrue();
    expect(fixture.componentInstance.isStepValid()).toBeTrue();

    input.value = 'San José (Urug';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    const option = host.querySelector('typeahead-container button.dropdown-item') as HTMLButtonElement;
    expect(option.textContent).toContain('Uruguay');
    option.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.form.get('equipmentInfo.registeredProvince')?.value).toBe('UY-SJ');

    input.blur();
    input.focus();
    input.value = 'Buenos Aires (Argentina';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    const suffixOption = Array.from(host.querySelectorAll('typeahead-container button.dropdown-item'))
      .find(button => button.textContent?.trim() === 'Buenos Aires (Argentina)') as HTMLButtonElement;
    expect(suffixOption).toBeTruthy();
    suffixOption.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.form.get('equipmentInfo.registeredProvince')?.value).toBe('AR-B');
  });

  it('keeps the parking province required when search text is erased or cleared', async () => {
    await TestBed.configureTestingModule({
      imports: [EquipmentStepComponent],
      providers: [{ provide: StepperService, useValue: jasmine.createSpyObj('StepperService', ['markStepValid']) }],
    }).compileComponents();
    const fixture = TestBed.createComponent(EquipmentStepComponent);
    fixture.componentInstance.form = new FormGroup({});
    fixture.componentInstance.cartItem = { activitySubType: 'vehicleParking' } as CartItem;
    fixture.componentInstance.user = {
      'custom:licensePlate': 'ABC123',
      'custom:vehicleRegLocale': 'CA-BC',
    };
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const input = host.querySelector('app-province-search input') as HTMLInputElement;
    const region = fixture.componentInstance.form.get('equipmentInfo.registeredProvince')!;
    expect(fixture.componentInstance.isStepValid()).toBeTrue();
    expect(input.getAttribute('aria-required')).toBe('true');

    input.value = 'Can';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(region.hasError('required')).toBeTrue();
    expect(fixture.componentInstance.isStepValid()).toBeFalse();
    expect(host.textContent).toContain('Province, state or territory is required.');

    region.setValue('CA-BC');
    fixture.detectChanges();
    (host.querySelector('button[aria-label="Clear province or state"]') as HTMLButtonElement).click();
    expect(region.hasError('required')).toBeTrue();
    expect(fixture.componentInstance.isStepValid()).toBeFalse();
  });
});
