import { useId } from 'react';
const palette = [
  ['#f9e7cc', '#f8b693', '#ff684c', '#91bfc2', '#347f90', '#19546b', '#0e3953', '#55a8b6'],
  ['#c0dce8', '#ffddab', '#fff7df', '#8895af', '#5b6885', '#344662', '#172d46', '#869ebe'],
  ['#f8d8ac', '#f2a37c', '#fffae5', '#d37b55', '#a64c36', '#6a3041', '#442537', '#df8856'],
  ['#b8ded7', '#fdedb7', '#fff1ce', '#8fb79a', '#548878', '#266353', '#143e43', '#7db8ac'],
  ['#c6c8fd', '#ffc2b6', '#fff4d0', '#a095cb', '#776bae', '#514580', '#322e57', '#a89adf'],
  ['#e5c0ac', '#ffd38c', '#fff8dc', '#df9584', '#b5645f', '#7f3e53', '#482e47', '#ec9c80'],
];
export function Landscape({ className = '', index = 0 }: { className?: string; index?: number }) {
  const id = 'is' + useId().replaceAll(/[^a-zA-Z0-9]/g, '');
  const [sky, haze, sun, far, mid, near, ink, sea] = palette[index % 6];
  if (index >= 2 && !className) {
    return <StillLife index={index} />;
  }
  const mount = index % 2;
  return (
    <svg
      aria-label={mount ? 'Mountain ridges at dawn' : 'Islands and a ferry at sunset'}
      className={'land ' + className}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      viewBox="0 0 720 214"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={sky} />
          <stop offset=".63" stopColor={haze} />
        </linearGradient>
        <linearGradient id={id + 's'} x2="0" y2="1">
          <stop stopColor={sky} />
          <stop offset=".25" stopColor={sea} />
          <stop offset="1" stopColor={mid} />
        </linearGradient>
        <g fill={ink} id={id + 'pine'}>
          <path d="M0 -42 -5 -28 -2 -29 -9 -17 -5 -18 -13 -5 -8 -7 -15 2 0 0 14 3 8 -7 13 -6 5 -19 9 -17 2 -29 5 -28Z" />
          <rect height="8" width="2" x="-1" />
        </g>
      </defs>
      <path d="M0 0H720V214H0Z" fill={'url(#' + id + ')'} />
      <circle cx={mount ? 280 : 443} cy={mount ? 72 : 78} fill={sun} r={mount ? 40 : 36} />
      <g fill="#fff9e8" opacity=".65">
        <path d="M42 71q19 -4 48 -3q10 -8 22 -6q22 -22 51 -5q24 -3 34 7l66 6zM478 52q16 -6 48 -6q29 -14 53 -1q42 2 52 6z" />
        <path d="M228 85q29 -2 48 -1q31 -14 61 -3l49 5z" />
      </g>
      {mount ? (
        <>
          <path
            d="M0 86L97 52 142 77 198 60 257 110 323 73 388 95 470 38 482 37 564 95 626 64 720 91V214H0Z"
            fill={far}
          />
          <path
            d="M258 146L401 79 470 38 436 75 458 66 376 124 492 86 514 99 604 82 720 112V214H0Z"
            fill={mid}
          />
          <path
            d="M396 81L470 38 482 37 532 73 507 64 513 76 483 55 470 66 478 50 452 69 456 57Z"
            fill="#fff7ea"
          />
          <path
            d="M0 43L92 66 164 103 214 108 279 139 363 156 447 112 518 131 591 98 642 105 720 76V214H0Z"
            fill={near}
          />
          <path d="M119 179C291 140 380 182 549 140l-28 74H119Z" fill={sea} />
          <path
            d="M0 88Q102 98 218 174L360 214H0ZM720 113Q604 83 476 180L344 214H720Z"
            fill={ink}
          />
          {Array.from({ length: 38 }, (_, i) => {
            const x = i < 19 ? i * 12 : 720 - (i - 19) * 14;
            const y = i < 19 ? 111 + i * 3.8 : 118 + (i - 19) * 4;
            return (
              <use
                href={'#' + id + 'pine'}
                key={i}
                transform={
                  'translate(' + x + ' ' + y + ') scale(' + (0.25 + ((i * 7) % 11) * 0.105) + ')'
                }
              />
            );
          })}
        </>
      ) : (
        <>
          <path
            d="M0 76Q72 38 148 92Q205 59 247 99Q281 79 310 93L343 102Q369 101 389 116Q430 130 462 112Q521 85 544 90Q569 49 624 76L720 29V155H0Z"
            fill={far}
          />
          <path
            d="M0 63C80 83 78 104 160 109Q204 96 237 110Q288 106 305 119L392 135H0ZM461 133Q527 125 560 102Q615 95 642 72L720 55V138Z"
            fill={mid}
          />
          <path d="M0 130H720V214H0Z" fill={'url(#' + id + 's)'} />
          <path
            d="M0 80Q89 72 140 116L214 130 279 144H0ZM720 84Q636 86 624 114Q553 122 517 148H720Z"
            fill={near}
          />
          {Array.from({ length: 32 }, (_, i) => (
            <path
              d={
                'M' +
                (i % 2 ? (i * 49) % 720 : 440 - ((i * 43) % 44)) +
                ' ' +
                (133 + ((i * 7) % 76)) +
                'h' +
                (8 + ((i * 23) % 68))
              }
              key={i}
              opacity={i % 3 ? 0.45 : 0.8}
              stroke={i % 2 ? sky : '#fff7d7'}
              strokeWidth={i % 5 === 0 ? 2 : 1}
            />
          ))}
          <g transform="translate(304 139)">
            <path d="M-71 15H5V6H24V0H55V7H66V15L14 16Z" fill="#fff9ea" />
            <path
              d="M0 12H77L69 19H5ZM17 6V2H23V6M38 0V-5H40V0M18 8H59V10H18ZM42 2H53V5H42Z"
              fill={ink}
            />
            <path d="M5 17H71V20H8Z" fill="#ed764c" />
          </g>
          <path
            d="M0 118Q75 107 149 162Q215 181 281 214H0ZM720 106Q669 103 623 151Q581 179 493 214H720Z"
            fill={ink}
          />
          {Array.from({ length: 22 }, (_, i) => (
            <use
              href={'#' + id + 'pine'}
              key={i}
              transform={
                'translate(' +
                (i < 11 ? i * 13 : 720 - (i - 11) * 9) +
                ' ' +
                (i < 11 ? 128 + i * i * 0.4 : 121 + (i - 11) * 3.6) +
                ') scale(' +
                (0.3 + ((i * 7) % 13) * 0.06) +
                ')'
              }
            />
          ))}
        </>
      )}
      <g className="birds" fill="none" stroke={ink} strokeLinecap="round" strokeWidth="1.8">
        {[0, 1, 2].map((i) => (
          <path
            d="M-8 -3Q-3 -3 0 1Q3 -4 10 -5"
            key={i}
            transform={
              'translate(' +
              (308 + i * 27) +
              ' ' +
              [52, 40, 49][i] +
              ') scale(' +
              (1 - i * 0.18) +
              ')'
            }
          />
        ))}
      </g>
    </svg>
  );
}
export function Mark() {
  return (
    <svg aria-hidden className="mark" viewBox="0 0 40 42">
      <g fill="currentColor">
        <rect
          height="34"
          opacity=".3"
          rx="7"
          transform="rotate(-10 20 21)"
          width="29"
          x="5"
          y="4"
        />
        <rect height="34" rx="6" width="28" x="8" y="5" />
      </g>
      <path d="M14 6v32" stroke="white" strokeOpacity=".55" />
      <path d="M21 5h8v16l-4-3-4 3Z" fill="#fff" />
    </svg>
  );
}

function StillLife({ index }: { index: number }) {
  const [sky, haze, sun, far, mid, near, ink] = palette[index];
  const soft = '#fff0d9';
  const leaves = (x: number, y: number, scale: number, tilt: number) => (
    <g transform={'translate(' + x + ' ' + y + ') rotate(' + tilt + ') scale(' + scale + ')'}>
      <path d="M0 0Q-16 -70 10 -158" fill="none" stroke={near} strokeWidth="4" />
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          d="M0 0Q13 -39 68 -38Q54 0 0 0"
          fill={i % 2 ? near : mid}
          key={i}
          transform={
            'translate(' +
            [-4, -5, -3, 3, 7][i] +
            ' ' +
            (-33 - i * 28) +
            ') scale(' +
            (i % 2 ? 1 : -1) +
            ' 1)'
          }
        />
      ))}
    </g>
  );
  return (
    <svg
      aria-label={
        [
          '',
          '',
          'Fresh bread by the window',
          'A collection of houseplants',
          'Books by moonlight',
          'Pottery on a shelf',
        ][index]
      }
      className="land"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      viewBox="0 0 720 214"
    >
      <path d="M0 0h720v214H0z" fill={sky} />
      <circle cx="255" cy="75" fill={haze} r="112" />
      <path d="M90 0H375L239 214H0Z" fill={sun} opacity=".24" />
      <path d="M0 178L720 143V214H0Z" fill={far} />
      <ellipse cx="374" cy="177" fill={near} opacity=".35" rx="166" ry="12" />
      {index === 2 ? (
        <>
          <path d="M165 177L267 123L592 181L437 211Z" fill={soft} />
          <path d="M224 168C228 51 411 25 449 131Q462 163 427 170Q309 190 224 168" fill={mid} />
          <path d="M243 139C292 40 411 59 433 141Q321 175 243 139" fill="#e79945" />
          {[288, 331, 371].map((x, i) => (
            <path
              d="M-7 40Q-12 5 25 -4Q25 16 -7 40"
              fill={soft}
              key={i}
              transform={'translate(' + x + ' ' + (98 - Math.sin(i * 1.6) * 18) + ')'}
            />
          ))}
          <path d="M477 92H552L539 163Q518 177 490 163Z" fill={near} />
          <circle cx="552" cy="119" fill="none" r="17" stroke={near} strokeWidth="9" />
          <path
            d="M506 78q-15 -19 3 -32t2 -30m17 59q-8 -10 3 -21t2 -16"
            fill="none"
            stroke={soft}
            strokeWidth="5"
          />
        </>
      ) : index === 3 ? (
        <>
          {leaves(320, 153, 0.9, -12)}
          {leaves(330, 148, 0.76, 32)}
          {leaves(478, 161, 0.6, 14)}
          {leaves(197, 139, 0.7, -28)}
          <path d="M256 116h132l-13 56q-54 21 -105 0Z" fill={soft} />
          <path d="M435 137h79q-1 67 -74 38Z" fill={ink} />
          <path d="M153 110h83l-7 57h-67Z" fill={far} />
          <path d="M268 134h110m-106 12h104" stroke={mid} strokeWidth="4" />
        </>
      ) : index === 4 ? (
        <>
          <circle cx="476" cy="74" fill={sun} r="48" />
          <circle cx="493" cy="55" fill={sky} r="44" />
          {[0, 1, 2].map((i) => (
            <g
              key={i}
              transform={
                'translate(' +
                (240 + i * 17) +
                ' ' +
                (146 - i * 36) +
                ') rotate(' +
                (i === 2 ? -6 : 0) +
                ')'
              }
            >
              <rect fill={[ink, mid, near][i]} height="34" rx="14" width="202" />
              <path d="M60 5H199V29H60Q44 17 60 5" fill={soft} />
              <path d="M67 12h129v2H67zM76 20h114v2H76z" fill={far} />
            </g>
          ))}
          <path d="M501 153q-8 -6 12 -18l-6 43 -11 -8 -13 7Z" fill={ink} />
          <path
            d="M197 44l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3ZM397 14l4 7 7 2 -7 3 -4 7 -2 -7 -8 -3 8 -2Z"
            fill={soft}
          />
        </>
      ) : (
        <>
          <path d="M0 172Q320 161 720 165V214H0Z" fill={near} />
          <path d="M245 171C168 92 288 94 263 24H323C298 94 417 91 341 171Z" fill={ink} />
          <path
            d="M243 97q46 22 103 0m-109 19q49 23 116 0"
            fill="none"
            stroke={haze}
            strokeWidth="7"
          />
          <path d="M426 166Q381 137 398 95H509Q524 145 482 166Z" fill={mid} />
          <ellipse cx="453" cy="95" fill={near} rx="56" ry="8" />
          <path d="M332 137Q350 211 443 180L461 137Z" fill={soft} />
          <ellipse cx="397" cy="137" fill={haze} rx="64" ry="7" />
        </>
      )}
    </svg>
  );
}
