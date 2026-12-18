import { Component, Input, Output, EventEmitter, OnInit } from '@angular/core';

import { FormGroup, ReactiveFormsModule, FormControl, Validators } from '@angular/forms';
import { NgdsFormsModule } from '@digitalspace/ngds-forms';
import { StepperService } from '../../../services/stepper.service';
import { CartItem } from '../../../../services/cart.service';
import { getProvinceCodeFromName } from '../../../../utils/address-utils';
import { ProvinceSearchComponent } from '../../../../shared/components/province-search/province-search.component';
import { merge } from 'rxjs';

@Component({
  selector: 'app-equipment-step',
  standalone: true,
  imports: [ReactiveFormsModule, NgdsFormsModule, ProvinceSearchComponent],
  templateUrl: './equipment-step.component.html',
  styleUrl: './equipment-step.component.scss'
})
export class EquipmentStepComponent implements OnInit {
  @Input() form: FormGroup | null = null;
  @Input() cartItem: CartItem | null = null;
  @Input() bookingSummary: any = null;
  @Input() user: any;
  
  @Output() stepCompleted = new EventEmitter<boolean>();
  @Output() stepValidated = new EventEmitter<boolean>();
  
  constructor(private stepperService: StepperService) {}
  
  ngOnInit(): void {
    this.initializeEquipmentFormControls();

    if (this.form) {
      merge(this.form.valueChanges, this.form.statusChanges).subscribe(() => {
        this.validateStep();
      });
    }
    
    this.validateStep();
  }
  
  private initializeEquipmentFormControls(): void {
    if (!this.form) return;

    const validators = this.isParkingPass ? [Validators.required] : [];

    if (!this.form.get('equipmentInfo')) {
      this.form.addControl('equipmentInfo', new FormGroup({
        licensePlate: new FormControl(this.user?.['custom:licensePlate'] || '', validators),
        registeredProvince: new FormControl(
          getProvinceCodeFromName(this.user?.['custom:vehicleRegLocale']) || this.user?.['custom:vehicleRegLocale'] || '',
          validators
        )
      }));
    }

    if (!this.form.get('equipmentDetails')) {
      this.form.addControl('equipmentDetails', new FormControl(''));
    }
  }

  get isParkingPass(): boolean {
    return this.cartItem?.activitySubType === 'vehicleParking';
  }

  get totalOccupants(): number {
    if (!this.cartItem?.occupants) return 0;
    const { totalAdult = 0, totalSenior = 0, totalYouth = 0, totalChild = 0 } = this.cartItem.occupants;
    return totalAdult + totalSenior + totalYouth + totalChild;
  }
  
  get totalNights(): number {
    if (!this.cartItem) return 0;
    const startDate = new Date(this.cartItem.startDate);
    const endDate = new Date(this.cartItem.endDate);
    const diffTime = Math.abs(endDate.getTime() - startDate.getTime());
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }
  
  isStepValid(): boolean {
    if (!this.form) return false;
    if (this.isParkingPass) {
      return !!this.form.get('equipmentInfo')?.valid;
    }
    return true;
  }
  
  validateStep(): void {
    const isValid = this.isStepValid();
    this.stepperService.markStepValid(2, isValid);

    this.stepValidated.emit(isValid);
  }
  
  goToNext(): void {
    
    if (this.isStepValid()) {
      this.cartItem.equipmentStepCompleted = true;
      this.stepCompleted.emit(true);
    }
  }
  
  goToPrevious(): void {
    this.stepperService.goPrevious();
  }
}
