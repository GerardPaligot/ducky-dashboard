import { Component, type ReactNode } from "react";
import Remark, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type Children = { children?: ReactNode };

// The dialog has its own title and sections above these.
const components: Components = {
  h1: ({ children }: Children) => <h3>{children}</h3>,
  h2: ({ children }: Children) => <h4>{children}</h4>,
  h3: ({ children }: Children) => <h5>{children}</h5>,
  h4: ({ children }: Children) => <h6>{children}</h6>,
  h5: ({ children }: Children) => <h6>{children}</h6>,
  a: ({ href, children }) =>
    href && /^https:\/\//i.test(href) ? (
      // The text can name another address.
      <a href={href} title={href} rel="noreferrer" target="_blank">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  img: ({ alt }) => <>[Image{alt && ": " + alt}]</>,
  table: ({ children }) => (
    <div className="wide-table">
      <table>{children}</table>
    </div>
  ),
};

// Thousands of nested quotes exhaust the stack, and would take the page with them.
class Fallback extends Component<{ text: string; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? (
      <pre>{this.props.text}</pre>
    ) : (
      this.props.children
    );
  }
}

// Shows text that a stranger may have written. HTML stays text, no image is loaded
// and only `https` links work.
export const Markdown = ({ text }: { text: string }) => (
  <Fallback key={text} text={text}>
    <Remark
      components={components}
      // "~5 minutes, then ~10" is not crossed out.
      remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
    >
      {text}
    </Remark>
  </Fallback>
);
