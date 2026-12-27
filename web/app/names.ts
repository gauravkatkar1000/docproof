// "HR_Policy_01_Workplace_Conduct.docx" reads as "Workplace Conduct". Downloads keep the real name.
export function displayName(file: string) {
  if (!file.includes("_")) return file; // already written for people
  const name = file
    .replace(/\.(pdf|docx|md|txt)$/i, "")
    .replace(/^(?:[A-Za-z]+_){0,3}\d{1,2}_/, "") // a numbering prefix
    .replaceAll("_", " ")
    .trim();
  return name || file;
}
