import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { connect } from "./lib/robot.svelte";
import { startDrive } from "./lib/drive.svelte";

connect();  // first, so nothing below can stop the connection coming up
startDrive();
mount(App, { target: document.getElementById("app")! });
