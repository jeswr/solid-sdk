// AUTHORED-BY Codex GPT-6
// Use the same palette as Calendar without loading all the Suite's theme data on worker wake.
module.exports = async function calendarColours() {
  const { tokens } = await import('@jeswr/suite-ui/tokens');
  const colours = tokens
    .filter(({ name }) => name.startsWith('--app-'))
    .map(({ name, light }) => ({ name, light }));
  return `export const tokens = ${JSON.stringify(colours)};`;
};
