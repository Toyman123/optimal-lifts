import React from 'react'
import ReactDOM from 'react-dom/client'
import './theme.css'
import { MotionConfig } from 'framer-motion'
import App from './App'
import { installPressFeedback } from './pressFeedback'

const removePressFeedback = installPressFeedback()
import.meta.hot?.dispose(removePressFeedback)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><MotionConfig reducedMotion="user"><App /></MotionConfig></React.StrictMode>,
)
