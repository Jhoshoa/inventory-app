import { configure } from "@testing-library/react-native";

// Con todas las pruebas en paralelo (y en CI) una pantalla puede tardar más de 1 s en
// mostrar lo que llega de la API de mentira: más margen para waitFor/findBy.
configure({ asyncUtilTimeout: 4000 });
