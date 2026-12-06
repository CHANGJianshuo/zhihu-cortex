type Props = { size?: number; flip?: boolean; carryingStar?: boolean; className?: string }

export default function KanshanRunner({ size = 64, flip = false, carryingStar = false, className = '' }: Props) {
  return (
    <svg className={'ks-runner ' + className} width={size} height={size} viewBox="0 0 144 136"
      aria-hidden="true" focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g transform={flip ? 'translate(144 0) scale(-1 1)' : undefined}>
        <g stroke="#76b9f1" strokeWidth="2.5" opacity=".8">
          <path d="M7 67h20M14 73h11" />
        </g>
        <g fill="#fff" stroke="#9bb1c7" strokeWidth="1.6">
          <circle className="ks-dust ks-dust-one" cx="26" cy="116" r="5" />
          <circle className="ks-dust ks-dust-two" cx="15" cy="109" r="3.3" />
        </g>
        <g className="ks-torso" stroke="#172233" strokeWidth="2.6">
          <path className="ks-tail" fill="#f5f9ff"
            d="M49 83c-9-12-19-8-18-2-12-1-13 12-5 15 7 5 15-1 23-6z" />
          <g className="ks-leg-back" fill="#253248" stroke="#0f172a">
            <path d="M71 93q5-4 10 1l-1 17q10 3 9 8-2 4-15 1-4-1-4-5z" />
            <path d="m77 116 7 1" stroke="#637893" />
          </g>
          <g className="ks-arm-back" fill="#253248" stroke="#0f172a">
            <path d="M86 65q4-4 8 0l3 14 7 4q4 4 0 8-5 3-14-5-4-4-4-12z" />
            <path d="m95 83 6 4" stroke="#52657e" />
          </g>
          <g className="ks-leg-front" fill="#253248" stroke="#0f172a">
            <path d="M55 93q5-4 10 0l-1 20 8 3q4 6-2 8l-13-1q-4-1-4-6z" />
            <path d="m58 118 9 2" stroke="#62758c" strokeWidth="3" />
          </g>
          <path fill="#fff" d="M43 56q0-18 12-25 16-10 37 0 13 5 13 15l14 2q11 2 10 12-2 13-26 16l-2 12q-1 17-29 17-31 1-33-15-1-11 4-34z" />
          <path fill="#e9f0f8" stroke="none" d="M42 71q2 24 30 26 19 1 29-9-3 15-29 15-31 0-31-14z" />
          <g className="ks-ears" fill="#fff">
            <path d="m46 43 1-27q1-11 8-6 9 7 14 22m7-1q5-22 11-20 5 1 9 24" />
            <path fill="#e6eef7" stroke="none" d="m51 33 1-16 10 15z" />
          </g>
          <ellipse cx="86" cy="43" rx="3.2" ry="4.3" fill="#1c2533" stroke="none" />
          <ellipse cx="85" cy="57" rx="6" ry="3.2" fill="#f4bfc1" stroke="none" />
          <path fill="#202733" d="M109 41q5-6 15-3 12 3 9 13-3 13-12 14-8 0-12-9-4-8 0-15z" />
          <path d="m116 42 5 1.5" stroke="#f5f9ff" strokeWidth="2.8" />
          <g className="ks-arm-front" fill="#253248" stroke="#0f172a">
            <path d="M52 66q5-6 9 0l2 14 8 5q5 4 1 8-4 3-12-2l-7-6q-3-4-1-19z" />
            <path d="m57 79 2 5 7 4" stroke="#475569" />
            {carryingStar && <path className="ks-star" d="m75 77 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"
              fill="#ffd35d" stroke="#ac7420" strokeWidth="1.5" />}
          </g>
        </g>
      </g>
    </svg>
  )
}
