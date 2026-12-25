import { describe, expect, it } from 'vitest'
import { withScheme } from '../src/address.js'

describe('the address somebody typed', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['http://example.com', 'http://example.com'],
    ['example.com/a', 'https://example.com/a'],
    ['localhost:3000', 'http://localhost:3000/'],
    ['127.0.0.1:8080/x', 'http://127.0.0.1:8080/x'],
    ['<https://example.com/>', 'https://example.com/'],
    ['"https://example.com/"', 'https://example.com/'],
    ['https//example.com', 'https://example.com/'],
    ['https://https://example.com', 'https://example.com/'],
    ['my flower shop', 'https://my flower shop']
  ])('%s', (typed, meant) => {
    expect(withScheme(typed)).toBe(meant)
  })
})
