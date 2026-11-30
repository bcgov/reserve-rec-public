import { FormGroup } from '@angular/forms';

import { EquipmentStepComponent } from './equipment-step.component';
import { StepperService } from '../../../services/stepper.service';

describe('EquipmentStepComponent', () => {
  const setup = (activitySubType: string, user: any = {}) => {
    const stepper = jasmine.createSpyObj<StepperService>('StepperService', ['markStepValid']);
    const component = new EquipmentStepComponent(stepper);
    component.form = new FormGroup({});
    component.cartItem = { activitySubType } as any;
    component.user = user;
    component.ngOnInit();
    return { component, stepper };
  };

  const setVehicle = (component: EquipmentStepComponent, licensePlate: string, registeredProvince: string) =>
    component.form!.get('equipmentInfo')!.setValue({ licensePlate, registeredProvince });

  it('blocks a parking pass until plate and province are both filled', () => {
    const { component, stepper } = setup('vehicleParking');

    expect(component.isStepValid()).toBeFalse();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, false);

    setVehicle(component, 'ABC123', '');
    expect(component.isStepValid()).toBeFalse();

    setVehicle(component, 'ABC123', 'British Columbia');
    expect(component.isStepValid()).toBeTrue();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, true);
  });

  it('treats a parking pass as valid when the saved profile already has vehicle info', () => {
    const { component } = setup('vehicleParking', {
      'custom:licensePlate': 'ABC123',
      'custom:vehicleRegLocale': 'British Columbia'
    });

    expect(component.isStepValid()).toBeTrue();
  });

  it('keeps vehicle info optional for other passes', () => {
    const { component, stepper } = setup('dayUse');

    expect(component.isStepValid()).toBeTrue();
    expect(stepper.markStepValid).toHaveBeenCalledWith(2, true);
  });
});
