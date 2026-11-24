import { DOMParser, XMLSerializer, type Element, type Node } from '@xmldom/xmldom';
import { AppError } from './errors.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const BLOCKED_ELEMENTS = new Set([
  'script',
  'style',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'canvas',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'html',
  'body',
  'img',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'handler',
  'listener',
  'discard',
]);

const SAFE_HREF = /^(?:#|data:image\/(?:png|jpe?g|gif|webp);base64,)/i;
const EXTERNAL_URL = /url\s*\(\s*(['"]?)(?!#)/i;

function invalidSvg(message: string): AppError {
  return new AppError('INVALID_SVG', message, 422);
}

function childNodes(node: Node): Node[] {
  const result: Node[] = [];
  for (let index = 0; index < node.childNodes.length; index += 1) {
    const child = node.childNodes.item(index);
    if (child) result.push(child);
  }
  return result;
}

function sanitizeAttributes(element: Element): void {
  const attributes = element.attributes;
  for (let index = attributes.length - 1; index >= 0; index -= 1) {
    const attribute = attributes.item(index);
    if (!attribute) continue;

    const name = (attribute.localName ?? attribute.name ?? '').toLowerCase();
    const qualifiedName = (attribute.name ?? '').toLowerCase();
    const value = attribute.value ?? '';

    const isHref = name === 'href' || qualifiedName === 'href' || qualifiedName.endsWith(':href');
    const isUnsafe =
      name.startsWith('on') ||
      name === 'style' ||
      name === 'src' ||
      name === 'target' ||
      name === 'externalresourcesrequired' ||
      name === 'formaction' ||
      (isHref && !SAFE_HREF.test(value)) ||
      EXTERNAL_URL.test(value);

    if (isUnsafe) {
      element.removeAttributeNode(attribute);
    }
  }
}

function sanitizeElement(element: Element): void {
  sanitizeAttributes(element);

  for (const child of childNodes(element)) {
    if (child.nodeType === 1) {
      const childElement = child as Element;
      const localName = (childElement.localName ?? childElement.nodeName ?? '').toLowerCase();
      const namespace = childElement.namespaceURI;

      if (BLOCKED_ELEMENTS.has(localName) || (Boolean(namespace) && namespace !== SVG_NS)) {
        element.removeChild(childElement);
        continue;
      }

      sanitizeElement(childElement);
    } else if (child.nodeType === 7 || child.nodeType === 8) {
      // Processing instructions and comments can hide external references;
      // remove them before serialization.
      element.removeChild(child);
    }
  }
}

export function sanitizeSvg(input: Buffer): Buffer {
  const source = input.toString('utf8').replace(/^\uFEFF/, '');

  if (/<!ENTITY/i.test(source)) {
    throw invalidSvg('SVG entity declarations are not allowed');
  }

  // External subsets are unnecessary for rasterization and are a common XXE
  // vector. Remove the declaration entirely before parsing.
  const withoutDoctype = source.replace(/<!DOCTYPE[\s\S]*?>/gi, '');

  let document;
  try {
    document = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') throw new Error(message);
      },
    }).parseFromString(withoutDoctype, 'image/svg+xml');
  } catch {
    throw invalidSvg('The SVG could not be parsed');
  }

  const root = document.documentElement;
  if (!root || (root.localName ?? root.nodeName).toLowerCase() !== 'svg') {
    throw invalidSvg('The uploaded file is not an SVG document');
  }
  if (Boolean(root.namespaceURI) && root.namespaceURI !== SVG_NS) {
    throw invalidSvg('The SVG uses an unsupported namespace');
  }

  sanitizeElement(root);

  const serialized = new XMLSerializer().serializeToString(root);
  if (serialized.length === 0) {
    throw invalidSvg('The SVG is empty after sanitization');
  }

  return Buffer.from(serialized, 'utf8');
}
