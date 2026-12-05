<template>
  <svg
    viewBox="0 0 760 510"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <clipPath id="login-globe-clip"><circle cx="382" cy="255" r="177" /></clipPath>
    </defs>
    <g class="orbit" stroke="var(--login-color-grid)">
      <ellipse cx="382" cy="255" rx="300" ry="198" />
      <ellipse cx="382" cy="255" rx="340" ry="228" />
      <path d="M42 255H722M382 27V483" stroke-dasharray="3 8" />
    </g>
    <circle cx="382" cy="255" r="177" fill="var(--login-color-globe)" />
    <g clip-path="url(#login-globe-clip)" fill="var(--login-color-land)">
      <path
        d="M221 155L258 134L281 150L312 146L330 170L306 191L302 217L279 227L284 251L264 264L251 243L224 233L208 203ZM290 267L319 277L335 306L319 335L307 371L288 390L285 355L271 326L278 298ZM360 112L396 101L415 119L398 137L374 133ZM387 172L420 159L447 171L465 160L500 180L523 208L503 224L474 211L458 229L439 221L425 198L404 200L399 219L378 213L366 193ZM386 229L425 227L447 249L441 282L424 314L404 325L391 302L390 277L375 256ZM459 243L482 237L493 255L482 278L466 273ZM491 326L523 315L548 332L536 350L501 353L488 339Z"
      />
    </g>
    <g stroke="var(--login-color-line)" stroke-width="1" opacity="0.6">
      <circle cx="382" cy="255" r="177" />
      <ellipse cx="382" cy="255" rx="118" ry="177" />
      <ellipse cx="382" cy="255" rx="57" ry="177" />
      <ellipse cx="382" cy="255" rx="177" ry="63" />
      <path d="M229 166C319 195 445 195 535 166M229 344C319 315 445 315 535 344" />
    </g>
    <path
      d="M166 234C227 63 525 50 604 205M186 357C343 445 565 348 582 213"
      stroke="var(--login-color-accent)"
      stroke-width="2"
      stroke-dasharray="6 7"
    />
    <path
      d="M283 198Q411 104 481 253Q423 368 283 198"
      stroke="var(--login-color-accent)"
      stroke-width="2"
    />
    <g fill="var(--login-color-accent)" stroke="var(--login-color-paper)" stroke-width="4">
      <circle cx="283" cy="198" r="8" />
      <circle cx="481" cy="253" r="8" />
      <circle cx="364" cy="321" r="8" />
    </g>
    <g transform="translate(119 155)">
      <rect
        width="135"
        height="101"
        rx="12"
        fill="var(--login-color-paper)"
        stroke="var(--login-color-rule)"
      />
      <path
        d="M46 26L71 13L96 26V56L71 70L46 56Z"
        fill="var(--login-color-pale)"
        stroke="var(--login-color-accent)"
        stroke-width="2"
        stroke-linejoin="round"
      />
      <path
        d="M46 26L71 40L96 26M71 40V70M59 20L84 33"
        stroke="var(--login-color-accent)"
        stroke-width="2"
      />
      <text x="68" y="89" text-anchor="middle">商品发现</text>
    </g>
    <g transform="translate(524 157)">
      <rect
        width="135"
        height="101"
        rx="12"
        fill="var(--login-color-paper)"
        stroke="var(--login-color-rule)"
      />
      <path d="M38 61V24M38 61H100" stroke="var(--login-color-line)" stroke-width="2" />
      <path
        d="M47 49L63 38L77 44L96 23"
        stroke="var(--login-color-accent)"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M85 23H96V34"
        stroke="var(--login-color-accent)"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <text x="68" y="89" text-anchor="middle">趋势监控</text>
    </g>
    <g transform="translate(270 350)">
      <rect
        width="172"
        height="69"
        rx="12"
        fill="var(--login-color-paper)"
        stroke="var(--login-color-rule)"
      />
      <circle cx="35" cy="32" r="12" stroke="var(--login-color-accent)" stroke-width="2" />
      <path
        d="M44 41L52 49M30 32L34 36L41 28"
        stroke="var(--login-color-accent)"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <text x="68" y="39">关键词关联</text>
    </g>
    <path d="M577 104L614 115L592 122L585 144L577 104Z" fill="var(--login-color-accent)" />
  </svg>
</template>

<style scoped>
svg {
  display: block;
  width: 100%;
  height: auto;
}
text {
  fill: var(--login-color-ink);
  font: 14px var(--login-font-body);
}
</style>
