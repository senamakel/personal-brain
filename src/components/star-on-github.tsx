import { Star } from 'lucide-react'

const REPO = 'https://github.com/tinyhumansai/superbrain'

const GitHubMark = () => (
  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="size-[18px] shrink-0">
    <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.36-3.88-1.36-.52-1.34-1.28-1.7-1.28-1.7-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
  </svg>
)

export const StarOnGitHub = () => (
  <a
    href={REPO}
    target="_blank"
    rel="noopener noreferrer"
    className="group flex h-9 items-center gap-2 rounded-md border border-border px-2.5 text-sm font-medium transition-colors hover:border-[#ffd02e]/60 hover:bg-star/[0.05] focus-visible:outline-2 focus-visible:outline-ring"
  >
    <GitHubMark />
    <span className="whitespace-nowrap">Star on GitHub</span>
    <span className="sr-only"> (opens in a new tab)</span>
    <Star aria-hidden className="ml-auto size-4 shrink-0 text-[#ffd02e] transition-transform group-hover:fill-current motion-safe:group-hover:scale-125 motion-safe:group-hover:rotate-[72deg]" />
  </a>
)
