import { motion, useReducedMotion } from 'framer-motion'
import { ArrowDown, ArrowRight, Barbell, Check, ClockCountdown, WarningCircle } from '@phosphor-icons/react'
import { ContinuityDemo, LoggingDemo, TimerDemo, useDemoActivity } from './HomepageDemos'

function Mark() {
  return (
    <span className="site-mark">
      <Barbell size={24} weight="bold" />
    </span>
  )
}

function WorkoutPreview() {
  return (
    <div className="workout-preview" aria-label="Example workout notes">
      <div className="preview-top">
        <span>
          <Barbell size={13} /> Optimal Lifts
        </span>
        <span className="demo-example">EXAMPLE</span>
      </div>
      <div className="preview-heading">
        <span>YOUR WORKOUT</span>
        <h3>Push day</h3>
        <small>Notes</small>
      </div>
      <div className="preview-note">
        <strong>Incline DB press</strong>
        <span>
          70x8 70x7 <Check size={11} />
        </span>
        <em>Felt good. Go up next time.</em>
        <strong>Chest press</strong>
        <span>
          120x10 120x9 <Check size={11} />
        </span>
        <strong>Lateral raise</strong>
        <span>20x12 20x10</span>
        <span className="preview-cursor" />
      </div>
      <div className="preview-saved">
        <Check size={12} /> Notes saved
      </div>
    </div>
  )
}

export function Landing() {
  const reduced = Boolean(useReducedMotion())
  const heroActivity = useDemoActivity()
  const fade = { hidden: { opacity: 0, y: 12 }, visible: { opacity: 1, y: 0, transition: { duration: 0.65 } } }
  const sectionMotion = {
    initial: reduced ? (false as const) : { opacity: 0, y: 22 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.18 },
    transition: { duration: 0.6 },
  }
  return (
    <div className="landing landing-premium">
      <a className="skip-link" href="#landing-main">
        Skip to content
      </a>
      <header className="site-header">
        <a className="site-brand" href="/" aria-label="Optimal Lifts home">
          <Mark />
          <span>
            Optimal<strong>Lifts</strong>
          </span>
        </a>
        <nav aria-label="Site navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#your-training">Your training</a>
          <a className="site-open" href="/app">
            Open app <ArrowRight size={16} />
          </a>
        </nav>
      </header>
      <main id="landing-main">
        <section className="site-hero" data-running={heroActivity.running}>
          <div className="hero-inner">
            <motion.div
              className="hero-copy"
              initial={reduced ? false : 'hidden'}
              animate="visible"
              variants={{ visible: { transition: { staggerChildren: 0.13, delayChildren: 0.07 } } }}
            >
              <motion.h1 variants={{ visible: { transition: { staggerChildren: 0.13 } } }}>
                <motion.span
                  variants={{
                    hidden: { opacity: 0, y: 18, filter: 'blur(5px)' },
                    visible: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.75 } },
                  }}
                >
                  Your workout.
                </motion.span>
                <motion.span
                  variants={{
                    hidden: { opacity: 0, y: 18, filter: 'blur(5px)' },
                    visible: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.75 } },
                  }}
                >
                  In your own words.
                </motion.span>
              </motion.h1>
              <motion.p className="hero-description" variants={fade}>
                Type “two sets of shoulder press at 105 for 10.” AI turns it into sets, the app checks every number
                against what you wrote, and you approve it.
              </motion.p>
              <motion.div className="hero-actions" variants={fade}>
                <a className="site-button" href="/demo">
                  Try the demo <ArrowRight size={17} />
                </a>
                <a className="hero-secondary" href="/app">
                  Sign in
                </a>
              </motion.div>
              <motion.span className="hero-footnote" variants={fade}>
                No account needed for the demo.
              </motion.span>
            </motion.div>
            <motion.div
              ref={heroActivity.ref}
              className="hero-art"
              data-running={heroActivity.running}
              initial={reduced ? false : { opacity: 0, y: 20, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: reduced ? 0 : 0.45, duration: 0.9 }}
            >
              <div className="hero-product-stage">
                <div className="hero-product-label"> Example workout </div>
                <div className="hero-preview-float">
                  <WorkoutPreview />
                </div>
                <div className="preview-rest" aria-label="Example rest timer">
                  <span className="hero-mini-ring">
                    <ClockCountdown size={20} />
                  </span>
                  <div>
                    <small>REST BETWEEN SETS</small>
                    <strong>1:30</strong>
                  </div>
                  <span className="rest-preview-bars">
                    <i />
                    <i />
                  </span>
                </div>
                <div className="hero-save-chip">
                  <Check size={12} /> Right where you left off
                </div>
              </div>
            </motion.div>
          </div>
          <a href="#how-it-works" className="hero-scroll" aria-label="See how Optimal Lifts works">
            <ArrowDown size={21} />
          </a>
        </section>
        <motion.section {...sectionMotion} className="site-section introduction" id="how-it-works">
          <div className="intro-copy">
            <h2>Write it how you’d say it.</h2>
            <p>
              If a number isn’t in your note, or an exercise doesn’t match, the app asks. It doesn’t guess. On an iPhone
              with Apple Intelligence, your notes are read on the phone. On the web, Google Gemini reads them.
            </p>
          </div>
          <div className="notes-demonstration">
            <p className="reading-from">two sets of shoulder press at 105 for 10, then decline press 135x8</p>
            <div className="demo-line">
              <span>Shoulder Press</span>
              <strong>105×10 &nbsp; 105×10</strong>
            </div>
            <p className="reading-ask">
              <WarningCircle size={20} /> “decline press” isn’t in this workout. Add it first, or fix the name.
            </p>
            <div className="demo-result">
              <Check size={17} />
              <span>Add only these 2 sets</span>
            </div>
          </div>
        </motion.section>
        <section className="site-section training-features" id="your-training">
          <motion.div {...sectionMotion} className="features-heading">
            <h2>
              Just what you need
              <br />
              between sets.
            </h2>
          </motion.div>
          <div className="feature-columns">
            <motion.article
              {...sectionMotion}
              transition={{ duration: 0.55 }}
              whileHover={reduced ? undefined : { y: -5 }}
            >
              <LoggingDemo />
              <div className="feature-copy">
                <h3>Room for your notes</h3>
                <p>Log weight and reps, how a set felt, or what to try next time. Your draft saves as you type.</p>
              </div>
            </motion.article>
            <motion.article
              {...sectionMotion}
              transition={{ duration: 0.55, delay: 0.1 }}
              whileHover={reduced ? undefined : { y: -5 }}
              className="timer-feature-card"
            >
              <TimerDemo />
              <div className="feature-copy">
                <h3>Rest at your pace</h3>
                <p>Choose your rest time. Start, pause, or adjust it without leaving your workout.</p>
              </div>
            </motion.article>
            <motion.article
              {...sectionMotion}
              transition={{ duration: 0.55, delay: 0.2 }}
              whileHover={reduced ? undefined : { y: -5 }}
            >
              <ContinuityDemo />
              <div className="feature-copy">
                <h3>Something to come back to</h3>
                <p>
                  Keep your routines and previous sessions together. Sign in to keep your workouts in sync across
                  devices.
                </p>
              </div>
            </motion.article>
          </div>
        </section>
        <motion.section {...sectionMotion} className="site-cta">
          <div>
            <h2>See it with real sets in it.</h2>
            <p>Look around with sample workouts. Nothing to sign up for.</p>
            <a className="site-button" href="/demo">
              Try the demo <ArrowRight size={17} />
            </a>
          </div>
          <Barbell className="cta-barbell" size={155} weight="duotone" />
        </motion.section>
      </main>
      <footer className="site-footer">
        <a className="site-brand" href="/">
          <Mark />
          <span>
            Optimal<strong>Lifts</strong>
          </span>
        </a>
        <a href="https://github.com/Toyman123/optimal-lifts">Code on GitHub</a>
        <a href="/app">
          Open app <ArrowRight size={15} />
        </a>
      </footer>
    </div>
  )
}
