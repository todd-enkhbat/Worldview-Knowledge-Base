import { LazyMotion, MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

const features = () => import('./motionFeatures.ts').then(module => module.default)
export function Motion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={{ duration: .18, ease: [.22, .8, .24, 1] }}>
    <LazyMotion features={features}>{children}</LazyMotion>
  </MotionConfig>
}
