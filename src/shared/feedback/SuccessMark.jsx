// One way to say "you did it", shared by every Kynda Learning tool:
// a teal check, "That's it", and one line saying what the student did.
//
// Teal, because teal is the student's own sound and choices across the tools.
// Never gold: gold means ownership (a kept chord), not "good". No score, no
// stars: it names the achievement, then the tool's reflection follows.
import './SuccessMark.css'

export function SuccessMark({ detail, title = 'That’s it', size = 'large', className = '' }) {
  return (
    <div className={`k-success k-success--${size} ${className}`.trim()} role="status">
      <svg className="k-success__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="12" />
        <path d="M6.8 12.4l3.4 3.4 7-7.4" />
      </svg>
      <p className="k-success__text">
        <strong className="k-success__title">{title}</strong>
        {detail && <span className="k-success__detail">{detail}</span>}
      </p>
    </div>
  )
}
