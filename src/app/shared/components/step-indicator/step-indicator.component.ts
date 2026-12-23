import { Component, Input } from '@angular/core';

// Read-only stepper that looks like the checkout progress indicator.
// Steps before currentStep show as completed; nothing is clickable.
@Component({
  selector: 'app-step-indicator',
  standalone: true,
  imports: [],
  templateUrl: './step-indicator.component.html',
  styleUrl: './step-indicator.component.scss'
})
export class StepIndicatorComponent {
  @Input({ required: true }) steps: string[] = [];
  // Zero-based index of the active step
  @Input() currentStep = 0;
}
