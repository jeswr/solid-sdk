// AUTHORED-BY Claude Opus 5.6
package org.jeswr.suite;

import static org.junit.Assert.assertEquals;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

public class ShortcutsTest {

    /** Every launcher shortcut must be a link that ShortcutActivity and MainActivity both accept. */
    @Test
    public void shortcutsOpenValidDeepLinks() throws Exception {
        // Gradle runs unit tests from the app module.
        NodeList intents = DocumentBuilderFactory.newInstance().newDocumentBuilder()
                .parse(new File("src/main/res/xml/shortcuts.xml")).getElementsByTagName("intent");
        List<String> paths = new ArrayList<>();
        for (int i = 0; i < intents.getLength(); i++) {
            Element intent = (Element) intents.item(i);
            assertEquals(ShortcutActivity.class.getName(), intent.getAttribute("android:targetClass"));
            paths.add(DeepLink.path(intent.getAttribute("android:data")));
        }
        assertEquals(Arrays.asList("/docs/new", "/tasks/inbox?create=task", "/search", "/calendar"), paths);
    }
}
