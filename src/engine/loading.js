// Give input and painting a chance between CPU-heavy loading stages.
export function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
