import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { readDescription } from './ai'
import { WorkoutReader } from './WorkoutReader'

vi.mock('./ai', () => ({
  AppleFailed: class extends Error {},
  readDescription: vi.fn(),
}))
const exercises = [{ id: 'press', name: 'Incline DB Press', aliases: [], bodyweight: false }]
const read = async (answer: { note: string; issues: string[] }) => {
  vi.mocked(readDescription).mockResolvedValue({ ...answer, reader: 'gemini' })
  const onApply = vi.fn()
  render(<WorkoutReader exercises={exercises} onApply={onApply} />)
  fireEvent.change(screen.getByLabelText('Say what you did'), { target: { value: 'incline press 70 for 7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn into sets' }))
  return onApply
}
afterEach(cleanup)

it('changes nothing until the person adds the sets', async () => {
  const onApply = await read({ note: 'Incline DB Press\n70x7', issues: [] })
  const add = await screen.findByRole('button', { name: 'Add 1 set' })
  expect(onApply).not.toHaveBeenCalled()
  fireEvent.click(add)
  expect(onApply).toHaveBeenCalledWith('Incline DB Press\n70x7')
})
it('shows what it is unsure of beside the sets it is sure of', async () => {
  await read({ note: 'Incline DB Press\n70x7', issues: ['Confirm the second set.'] })
  expect(await screen.findByRole('button', { name: 'Add only this set' })).toBeTruthy()
  expect(screen.getByText('Confirm the second set.')).toBeTruthy()
})
it('offers nothing to add when nothing was clear', async () => {
  await read({ note: '', issues: ['What weight?'] })
  expect(await screen.findByText('What weight?')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull()
})
it('drops the preview when the words change', async () => {
  await read({ note: 'Incline DB Press\n70x7', issues: [] })
  await screen.findByRole('button', { name: 'Add 1 set' })
  fireEvent.change(screen.getByLabelText('Say what you did'), { target: { value: 'actually 65' } })
  expect(screen.queryByRole('button', { name: 'Add 1 set' })).toBeNull()
})
it('says so when reading fails', async () => {
  vi.mocked(readDescription).mockRejectedValue(new Error('Can’t reach the server.'))
  render(<WorkoutReader exercises={exercises} onApply={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Say what you did'), { target: { value: 'press' } })
  fireEvent.click(screen.getByRole('button', { name: 'Turn into sets' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Can’t reach the server.')
})
