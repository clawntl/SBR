import { mount } from "svelte";
import "./app.css";
import "./lib/theme.svelte";      // before anything is drawn
import App from "./App.svelte";
import { connect } from "./lib/robot.svelte";
import { startDrive } from "./lib/drive.svelte";
import { startPads } from "./lib/pad/input.svelte";
import "./lib/history";            // charts keep their history while their tab is closed
import "./lib/settings.svelte";    // and the settings list arrives once, on connecting

connect();  // first, so nothing below can stop the connection coming up
startDrive();
startPads();
mount(App, { target: document.getElementById("app")! });
