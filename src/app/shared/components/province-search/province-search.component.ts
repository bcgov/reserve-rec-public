import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { AbstractControl, FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TypeaheadModule } from 'ngx-bootstrap/typeahead';
import { allProvincesPickList } from '../../../utils/address-utils';

@Component({
  selector: 'app-province-search',
  standalone: true,
  imports: [FormsModule, TypeaheadModule],
  templateUrl: './province-search.component.html'
})
export class ProvinceSearchComponent implements OnInit {
  @Input({ required: true }) control!: AbstractControl;
  @Input({ required: true }) inputId!: string;
  @Input() label = 'Province, state or territory';
  @Input() required = false;

  readonly options = allProvincesPickList;
  search = '';
  private editing = false;
  private destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.syncSearch();
    this.control.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (!this.editing) this.syncSearch();
    });
  }

  private syncSearch(): void {
    const value = this.control.value;
    this.search = this.options.find(option => option.value === value)?.display ?? value ?? '';
  }

  onInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.editing = true;
    this.control.setValue('');
    this.editing = false;
    if (value.trim()) {
      this.control.setErrors({ ...this.control.errors, selection: true });
    }
    this.control.markAsDirty();
    this.control.markAsTouched();
  }

  onSelect(code: string): void {
    this.control.setValue(code);
  }

  clear(): void {
    this.control.setValue('');
    this.control.markAsDirty();
    this.control.markAsTouched();
  }
}
