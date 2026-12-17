import { Component, Input, Output, EventEmitter, OnInit, OnChanges, OnDestroy, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NgdsFormsModule } from '@digitalspace/ngds-forms';
import { StepperService } from '../../../services/stepper.service';
import { ConfigService } from '../../../../services/config.service';
import { FacilityService } from '../../../../services/facility.service';
import { CartItem } from '../../../../services/cart.service';
import { Subscription } from 'rxjs';
import { Constants } from '../../../../constants';
import { CartItemComponent } from '../../../../cart/cart-item/cart-item.component';

@Component({
  selector: 'app-confirm-details-step',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, NgdsFormsModule, CartItemComponent],
  templateUrl: './confirm-details-step.component.html',
  styleUrl: './confirm-details-step.component.scss',
})
export class ConfirmDetailsStepComponent implements OnInit, OnChanges, OnDestroy {
  @Input() form: FormGroup | null = null;
  @Input() cartItem: CartItem | null = null;
  @Input() bookingSummary: any = null;
  
  @Output() stepCompleted = new EventEmitter<boolean>();
  @Output() stepValidated = new EventEmitter<boolean>();
  
  waiverRequired = false;
  // True until we know whether the waiver applies, so its content doesn't pop in after the page shows.
  waiverLoading = false;
  winterConditionsCheck = false;
  waiverUrl = '';
  waiverFilename = '';
  
  private formSubscription: Subscription | null = null;
  
  constructor(
    private stepperService: StepperService,
    private configService: ConfigService,
    private facilityService: FacilityService
  ) {}
  
  ngOnChanges(changes: SimpleChanges): void {
    // The first change is handled by ngOnInit; checking here too fetched the facility twice.
    if (changes['cartItem'] && !changes['cartItem'].firstChange) {
      this.checkWaiverRequired();
      this.validateStep();
    }
    if (changes['form'] && !changes['form'].firstChange) {
      this.setupFormValidation();
    }
  }
  
  ngOnInit(): void { 
    const config = this.configService.config;
    const assetsUrl = config['ASSETS_S3_URL'] || '/dayuse/assets/images';
    this.waiverFilename = config['WAIVER_FILENAME'] || 'waiver.pdf';
    this.waiverUrl = `${assetsUrl}/${this.waiverFilename}`;
    this.checkWaiverRequired();
    this.validateStep();
    this.setupFormValidation();
  }
  
  ngOnDestroy(): void {
    this.unsubscribeFromForm();
  }
  
  private setupFormValidation(): void {
    if (this.form) {
      this.unsubscribeFromForm();
      this.formSubscription = this.form.valueChanges.subscribe(() => {
        this.validateStep();
      });
      this.validateStep();
    }
  }

  getActivityDisplayName(): string {
    const activityType = this.cartItem?.activityType;
    return Constants.activityTypes[activityType]?.display || this.cartItem?.productName || 'Activity';
  }
  
  private unsubscribeFromForm(): void {
    if (this.formSubscription) {
      this.formSubscription.unsubscribe();
      this.formSubscription = null;
    }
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
  
  validateStep(): void {
    if (!this.cartItem) {
      this.stepperService.markStepValid(0, false);
      this.stepValidated.emit(false);
      return;
    }
      
    // Check if user has acknowledged the booking details
    const acknowledgeDetails = this.form?.get('acknowledgeDetails')?.value;
    
    // Check if winter conditions acknowledgment is satisfied (only required if waiver is required)
    const winterConditionsAcknowledged = this.isWinterConditionsAcknowledged();

    const isValid = !!acknowledgeDetails && winterConditionsAcknowledged;

    this.stepperService.markStepValid(0, isValid);
    this.stepValidated.emit(isValid);
  }
  
  private isWinterConditionsAcknowledged(): boolean {
    if (this.waiverRequired) {
      return this.winterConditionsCheck;
    }
    return true;
  }
  
  onWinterConditionsCheckChange(checked: boolean): void {
    this.winterConditionsCheck = checked;
    
    // Store waiver data on the cart item when checkbox changes
    if (this.cartItem && this.waiverRequired) {
      this.cartItem.waiver = {
        waiverAccepted: checked,
        waiverVersion: this.waiverFilename,
        acceptedAt: new Date().toISOString()
      };
    }
    
    this.validateStep();
  }
  
  private async checkWaiverRequired(): Promise<void> {
    // Steps are rebuilt on navigation, so restore the tick saved on the cart item.
    this.winterConditionsCheck = !!this.cartItem?.waiver?.waiverAccepted;

    if (!this.cartItem?.collectionId || !this.cartItem?.facilityId) {
      this.waiverRequired = false;
      this.waiverLoading = false;
      return;
    }

    this.waiverLoading = true;
    try {
      const facilityResponse = await this.facilityService.getFacility(
        this.cartItem.collectionId
      );
      
      // Filter to find the specific facility
      const facilities = facilityResponse?.items || [];
      const facility = facilities.find(f => f.facilityId === this.cartItem?.facilityId);
      
      this.waiverRequired = facility?.winterLiabilityWaiver === true;

      this.validateStep();
    } catch (error) {
      console.error('Error checking facility features:', error);
      this.waiverRequired = false;
      this.validateStep();
    } finally {
      this.waiverLoading = false;
    }
  }
  
  goToNext(): void {
    if (this.cartItem?.detailsStepCompleted) {
      this.stepCompleted.emit(true);
      this.stepperService.goNext();
    }
  }
}
