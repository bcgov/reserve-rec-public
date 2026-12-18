import { Router } from '@angular/router';
import { StepperService } from '../../../services/stepper.service';
import { VisitorDetailsStepComponent } from './visitor-details-step.component';

describe('VisitorDetailsStepComponent account information', () => {
  it('displays stored location codes as names and preserves legacy names', () => {
    const component = new VisitorDetailsStepComponent({} as StepperService, {} as Router);
    component.user = {
      'custom:city': 'Victoria',
      'custom:province': 'CA-BC',
      'custom:country': 'CA',
    };

    expect(component.accountInfo.addressLines).toEqual(['N/A', 'Victoria, British Columbia', 'Canada']);

    component.user['custom:province'] = 'British Columbia';
    component.user['custom:country'] = 'Canada';
    expect(component.accountInfo.addressLines).toEqual(['N/A', 'Victoria, British Columbia', 'Canada']);
  });
});
