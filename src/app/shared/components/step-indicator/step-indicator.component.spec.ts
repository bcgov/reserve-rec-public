import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StepIndicatorComponent } from './step-indicator.component';

describe('StepIndicatorComponent', () => {
  let fixture: ComponentFixture<StepIndicatorComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StepIndicatorComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(StepIndicatorComponent);
    fixture.componentRef.setInput('steps', ['One', 'Two', 'Three']);
    fixture.componentRef.setInput('currentStep', 1);
    fixture.detectChanges();
  });

  it('marks earlier steps completed and the current step active', () => {
    const items: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('li'));
    expect(items.length).toBe(3);
    expect(items[0].classList).toContain('completed');
    expect(items[0].querySelector('.fa-circle-check')).not.toBeNull();
    expect(items[1].classList).toContain('active');
    expect(items[1].getAttribute('aria-current')).toBe('step');
    expect(items[2].classList).not.toContain('active');
    expect(items[2].textContent).toContain('3.');
  });

  // Mobile hides the titles of the other steps with d-none, which hides them from screen readers too (WCAG 1.3.1)
  it('keeps every step title for screen readers', () => {
    const items: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('li'));
    expect(items.map((item) => item.querySelector('.visually-hidden:last-child')?.textContent?.trim()))
      .toEqual(['One', 'Two', 'Three']);
    items.forEach((item) => {
      expect(item.querySelector('.text-truncate')?.getAttribute('aria-hidden')).toBe('true');
    });
  });
});
