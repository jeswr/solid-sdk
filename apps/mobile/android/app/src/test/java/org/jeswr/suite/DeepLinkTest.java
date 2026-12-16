// AUTHORED-BY Claude Opus 5.5
package org.jeswr.suite;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class DeepLinkTest {

    /** Gradle runs unit tests from the app module; the vectors live in apps/mobile/test. */
    private static JSONObject vectors() throws Exception {
        File file = new File("../../test/vectors/deep-links.json");
        if (!file.exists()) file = new File(System.getProperty("vectors", "test/vectors/deep-links.json"));
        return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
    }

    @Test
    public void agreesWithTheSharedVectors() throws Exception {
        JSONObject vectors = vectors();
        String appUrl = vectors.getString("appUrl");
        JSONArray cases = vectors.getJSONArray("cases");
        assertTrue(cases.length() > 20);
        for (int i = 0; i < cases.length(); i++) {
            JSONArray entry = cases.getJSONArray(i);
            String link = entry.getString(0);
            String expected = entry.isNull(1) ? null : entry.getString(1);
            assertEquals(link, expected, DeepLink.path(link));
            assertEquals(link, expected == null ? null : appUrl + expected, DeepLink.target(link, appUrl));
        }
    }

    @Test
    public void keepsTheAppOriginAndRefusesOversizeOrMissingInput() {
        assertEquals("http://localhost:4173/drive/my/",
            DeepLink.target("org.jeswr.suite.link://open/drive/my/", "http://localhost:4173"));
        assertEquals("https://localhost/a",
            DeepLink.target("org.jeswr.suite.link://open/a", "https://localhost/ignored/path"));
        assertNull(DeepLink.target("org.jeswr.suite.link://open/a", "capacitor://localhost"));
        assertNull(DeepLink.target("org.jeswr.suite.link://open/a", null));
        assertNull(DeepLink.path(null));
        String prefix = "org.jeswr.suite.link://open/";
        StringBuilder longPath = new StringBuilder(prefix);
        while (longPath.length() < DeepLink.MAX_LENGTH) longPath.append('a');
        assertEquals(DeepLink.MAX_LENGTH, longPath.length());
        assertEquals(longPath.substring(prefix.length() - 1), DeepLink.path(longPath.toString()));
        assertNull(DeepLink.path(longPath.append('a').toString()));
    }
}
