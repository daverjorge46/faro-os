package os.faro.phone

/** What the agent last put on (the song, artist or playlist asked for): shown with the player's buttons on Faro's screen. */
object NowPlaying {
    @Volatile var label: String = ""
}
