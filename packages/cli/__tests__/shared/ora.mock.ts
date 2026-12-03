/**
 * Spinner returned by the mocked `ora`, it prints nothing and every method chains like the real one.
 */
export const createSpinnerMock = () => {
  const spinnerMock = {
    start: vi.fn(() => spinnerMock),
    succeed: vi.fn(() => spinnerMock),
    fail: vi.fn(() => spinnerMock),
  };
  return spinnerMock;
};
