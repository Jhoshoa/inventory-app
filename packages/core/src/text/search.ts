/**
 * Texto para buscar sin importar mayúsculas ni tildes: "Azúcar" y "azucar" son lo mismo.
 * Se guarda así en el catálogo local y se aplica igual a lo que escribe la persona.
 */
export function searchText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
