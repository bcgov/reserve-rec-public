import { SimpleChange } from '@angular/core';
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

  describe('loading the waiver check', () => {
    const build = (facilityResult: any) => {
      const stepper = jasmine.createSpyObj<StepperService>('StepperService', ['markStepValid']);
      const facilities = jasmine.createSpyObj<FacilityService>('FacilityService', ['getFacility']);
      let resolve!: (v: any) => void;
      facilities.getFacility.and.returnValue(new Promise(r => (resolve = r)));
      const component = new ConfirmDetailsStepComponent(stepper, { config: {} } as ConfigService, facilities);
      component.form = new FormGroup({ acknowledgeDetails: new FormControl(false) });
      return { component, facilities, finish: async () => { resolve(facilityResult); await facilities.getFacility.calls.mostRecent().returnValue; } };
    };

    // Angular runs ngOnChanges (first change) before ngOnInit when the step is created.
    const create = (component: ConfirmDetailsStepComponent, item: any) => {
      component.cartItem = item;
      component.ngOnChanges({ cartItem: new SimpleChange(undefined, item, true) });
      component.ngOnInit();
    };

    it('holds the step until it knows whether the waiver is needed', async () => {
      const { component, finish } = build({ items: [{ facilityId: 2, winterLiabilityWaiver: true }] });
      create(component, waiverItem());

      expect(component.waiverLoading).toBeTrue();

      await finish();
      expect(component.waiverLoading).toBeFalse();
      expect(component.waiverRequired).toBeTrue();
    });

    it('fetches the facility once when the step opens', async () => {
      const { component, facilities, finish } = build({ items: [] });
      create(component, waiverItem());
      await finish();

      expect(facilities.getFacility).toHaveBeenCalledTimes(1);
    });

    it('shows the step without a waiver when the facility lookup fails', async () => {
      const { component, finish } = build(null);
      create(component, waiverItem());
      await finish();

      expect(component.waiverLoading).toBeFalse();
      expect(component.waiverRequired).toBeFalse();
    });

    it('does not wait when the cart item has no facility', () => {
      const { component, facilities } = build(null);
      create(component, { collectionId: 'bcparks_15' });

      expect(component.waiverLoading).toBeFalse();
      expect(facilities.getFacility).not.toHaveBeenCalled();
    });
  });
});
