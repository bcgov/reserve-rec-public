import { FormControl, FormGroup } from '@angular/forms';

import { ConfirmDetailsStepComponent } from './confirm-details-step.component';
import { StepperService } from '../../../services/stepper.service';
import { ConfigService } from '../../../../services/config.service';
import { FacilityService } from '../../../../services/facility.service';

describe('ConfirmDetailsStepComponent', () => {
  // Each checkout step is rebuilt when the user lands on it, so a "return" is a fresh component
  // given the same in-memory cart item and booking form.
  const setup = async (cartItem: any, acknowledgeDetails = true) => {
    const stepper = jasmine.createSpyObj<StepperService>('StepperService', ['markStepValid']);
    const config = { config: {} } as ConfigService;
    const facilities = jasmine.createSpyObj<FacilityService>('FacilityService', ['getFacility']);
    facilities.getFacility.and.resolveTo({ items: [{ facilityId: 2, winterLiabilityWaiver: true }] });

    const component = new ConfirmDetailsStepComponent(stepper, config, facilities);
    component.form = new FormGroup({ acknowledgeDetails: new FormControl(acknowledgeDetails) });
    component.cartItem = cartItem;
    component.ngOnInit();
    await facilities.getFacility.calls.mostRecent().returnValue;
    return { component, stepper };
  };

  const waiverItem = () => ({ collectionId: 'bcparks_15', facilityId: 2 } as any);

  it('keeps the waiver ticked when the user comes back to Details', async () => {
    const item = waiverItem();
    const first = await setup(item);
    first.component.onWinterConditionsCheckChange(true);

    const { component, stepper } = await setup(item);

    expect(component.winterConditionsCheck).toBeTrue();
    expect(stepper.markStepValid).toHaveBeenCalledWith(0, true);
  });

  it('starts the waiver unticked when it was never accepted', async () => {
    const { component, stepper } = await setup(waiverItem());

    expect(component.winterConditionsCheck).toBeFalse();
    expect(stepper.markStepValid).toHaveBeenCalledWith(0, false);
  });

  it('keeps the waiver unticked when the user unticked it before leaving', async () => {
    const item = waiverItem();
    const first = await setup(item);
    first.component.onWinterConditionsCheckChange(true);
    first.component.onWinterConditionsCheckChange(false);

    const { component } = await setup(item);

    expect(component.winterConditionsCheck).toBeFalse();
  });
});
