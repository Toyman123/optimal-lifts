import React from 'react'
import ReactDOM from 'react-dom/client'
import './theme.css'
import { MotionConfig } from 'framer-motion'
import App from './App'
import { ErrorScreen } from './ErrorScreen'
import { installPressFeedback } from './pressFeedback'

const removePressFeedback = installPressFeedback()
import.meta.hot?.dispose(removePressFeedback)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <ErrorScreen>
        <App />
      </ErrorScreen>
    </MotionConfig>
  </React.StrictMode>,
)
