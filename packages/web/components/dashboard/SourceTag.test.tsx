/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { SourceTag } from './SourceTag';

describe('SourceTag', () => {
  it('renders nothing when there is no source', () => {
    const { container } = render(<SourceTag />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows both portals when a class was joined from two sources', () => {
    render(<SourceTag sources={['Aeries', 'Canvas']} />);
    expect(screen.getByTestId('source-tag-Aeries')).toHaveTextContent('Aeries');
    expect(screen.getByTestId('source-tag-Canvas')).toHaveTextContent('Canvas');
  });

  it('labels a raw provider id', () => {
    render(<SourceTag provider="parent-square" />);
    expect(screen.getByTestId('source-tag-ParentSquare')).toHaveTextContent('ParentSquare');
  });
});
