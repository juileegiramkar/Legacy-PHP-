import { email, integer, min, string, validate } from '../src/common/validation';

const errorsFor = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { getResponse(): { message: string; errors: object } }).getResponse();
  }
  throw new Error('expected a validation error');
};

describe('validate', () => {
  it('reports every broken field in Laravel’s format', () => {
    expect(errorsFor(() => validate({ quantity: 0 }, { product_id: [integer], quantity: [integer, min(1)] }))).toEqual({
      message: 'The product id field is required. (and 1 more error)',
      errors: {
        product_id: ['The product id field is required.'],
        quantity: ['The quantity field must be at least 1.'],
      },
    });
  });

  it('trims strings and treats blank ones as missing', () => {
    expect(validate({ code: ' A ' }, { code: [string] })).toEqual({ code: 'A' });
    expect(errorsFor(() => validate({ code: '  ' }, { code: [string] })).message).toBe('The code field is required.');
  });

  // Expected values come from PHP's filter_var($value, FILTER_VALIDATE_EMAIL).
  it.each([
    ['a@b.co', true], ['a.b+c@ex-ample.co.uk', true], ["o'k@x.com", true], ['a@b.c1', true],
    ['a@b', false], ['.a@b.co', false], ['a..b@c.co', false], ['a@-b.co', false], ['a@b_c.co', false],
    ['ü@b.co', false], ['a@b.co.', false], ['a b@c.co', false], ['a@1.2', false],
  ])('email %s → %s', (value, valid) => {
    expect(email(value, 'email') === undefined).toBe(valid);
  });
});
