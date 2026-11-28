import { createContext, use } from "react";

// Whether GIFs play by themselves in messages for this person, as Play GIFs automatically on their
// profile leaves it (OSphera/spark#23), kept with their account and current in every tab. The workspace
// provides it; anywhere outside one, as in tests that render a message alone, GIFs play.
export const PlayGifsContext = createContext(true);

/** Whether GIFs play by themselves for whoever is signed in. */
export const usePlayGifs = () => use(PlayGifsContext);
