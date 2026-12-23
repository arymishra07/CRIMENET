import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SandboxRibbon } from './sandbox-ribbon';

describe('SandboxRibbon', () => {
  const originalEnv = process.env.NEXT_PUBLIC_SANDBOX_MODE;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_SANDBOX_MODE;
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SANDBOX_MODE = originalEnv;
  });

  it('renders nothing when NEXT_PUBLIC_SANDBOX_MODE is not set', () => {
    const { container } = render(<SandboxRibbon />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when NEXT_PUBLIC_SANDBOX_MODE is "false"', () => {
    process.env.NEXT_PUBLIC_SANDBOX_MODE = 'false';
    const { container } = render(<SandboxRibbon />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders ribbon when NEXT_PUBLIC_SANDBOX_MODE is "true"', () => {
    process.env.NEXT_PUBLIC_SANDBOX_MODE = 'true';
    render(<SandboxRibbon />);
    const ribbon = screen.getByTestId('sandbox-ribbon');
    expect(ribbon).toBeInTheDocument();
    expect(ribbon).toHaveTextContent('SANDBOX');
  });

  it('renders ribbon when enabled prop is explicitly true', () => {
    render(<SandboxRibbon enabled={true} />);
    const ribbon = screen.getByTestId('sandbox-ribbon');
    expect(ribbon).toBeInTheDocument();
    expect(ribbon).toHaveTextContent('SANDBOX');
  });

  it('does not render when enabled prop is explicitly false even if env is true', () => {
    process.env.NEXT_PUBLIC_SANDBOX_MODE = 'true';
    const { container } = render(<SandboxRibbon enabled={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders custom label and supports top-left position', () => {
    render(
      <SandboxRibbon
        enabled={true}
        label="SANDBOX TEST"
        position="top-left"
      />
    );
    const ribbon = screen.getByTestId('sandbox-ribbon');
    expect(ribbon).toBeInTheDocument();
    expect(ribbon).toHaveTextContent('SANDBOX TEST');
    expect(ribbon.className).toContain('-rotate-45');
  });
});
